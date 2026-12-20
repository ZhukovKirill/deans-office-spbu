import type { components } from "../../shared/schema";
import type { PointPlan } from "./api";

type Lesson = components["schemas"]["JournalLessonDto"];
type ImportLesson = components["schemas"]["JournalImportLesson"];
type Attendance = components["schemas"]["AttendanceMark"];
type Activity = components["schemas"]["ActivityMark"];

export const attendanceText = (mark: Attendance) => mark === "present" ? "Был" : mark === "absent" ? "Не был" : "";
export const activityText = (mark?: Activity) => mark === "plus" ? "+" : mark === "minus" ? "-" : "";

export function weightLabel(plan: PointPlan, kind: string, lessonCount: number) {
  const component = plan.components.find(x => x.kind === kind);
  if (!component) return "Не влияет на оценку";
  if (!lessonCount) return `${component.maximum} баллов за семестр · занятия пока не назначены`;
  return `${new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 4 }).format(Number(component.maximum) / lessonCount)} балла за занятие · ${component.maximum} за семестр`;
}

export async function exportJournal(courseId: string, courseName: string, lessons: Lesson[], plan: PointPlan) {
  const { Workbook } = await import("exceljs");
  const book = new Workbook();
  const active = lessons.filter(x => !x.isCancelled);
  const sheet = book.addWorksheet("Журнал", { views: [{ state: "frozen", xSplit: 2, ySplit: 2 }] });
  sheet.getCell("A1").value = courseName;
  sheet.getCell("A2").value = courseId;
  sheet.getCell("B1").value = "ID студента";
  sheet.getColumn(1).width = 38;
  sheet.getColumn(2).hidden = true;
  sheet.getRow(2).hidden = true;
  const students = lessons[0]?.rows ?? [];
  for (const [index, lesson] of active.entries()) {
    const column = 3 + index * 2;
    const date = new Intl.DateTimeFormat("ru-RU", { timeZone: "Europe/Moscow", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(lesson.startsAt));
    sheet.getCell(1, column).value = `${date}\nПосещение`;
    sheet.getCell(1, column + 1).value = `${date}\nРабота (+/-)`;
    sheet.getCell(2, column).value = `${lesson.lessonId}|${lesson.version}|attendance`;
    sheet.getCell(2, column + 1).value = `${lesson.lessonId}|${lesson.version}|activity`;
    sheet.getColumn(column).width = 20;
    sheet.getColumn(column + 1).width = 20;
    for (const [studentIndex, student] of students.entries()) {
      const row = 3 + studentIndex;
      const mark = lesson.rows.find(x => x.studentId === student.studentId);
      const attendance = sheet.getCell(row, column);
      attendance.value = attendanceText(mark?.attendance ?? "unmarked");
      attendance.dataValidation = { type: "list", allowBlank: true, formulae: ['"Был,Не был"'], showErrorMessage: true, error: "Выберите Был или Не был" };
      const activity = sheet.getCell(row, column + 1);
      activity.value = activityText(mark?.activity);
      activity.dataValidation = { type: "list", allowBlank: true, formulae: ['"+,-"'], showErrorMessage: true, error: "Введите + или -" };
    }
  }
  students.forEach((student, index) => {
    sheet.getCell(index + 3, 1).value = student.fullName;
    sheet.getCell(index + 3, 2).value = student.studentId;
  });
  sheet.getRow(1).height = 42;
  sheet.getRow(1).eachCell(cell => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF384C63" } };
    cell.alignment = { vertical: "middle", wrapText: true };
  });
  const rules = book.addWorksheet("Работы и правила");
  rules.columns = [{ width: 46 }, { width: 22 }, { width: 24 }];
  rules.addRow(["Дисциплина", courseName]);
  rules.addRow(["Посещение", weightLabel(plan, "attendance", active.length)]);
  rules.addRow(["Работа на уроке", weightLabel(plan, "activity", active.length)]);
  rules.mergeCells("B1:C1"); rules.mergeCells("B2:C2"); rules.mergeCells("B3:C3");
  for (let row = 1; row <= 3; row++) { rules.getRow(row).height = 30; rules.getCell(row, 2).alignment = { wrapText: true, vertical: "middle" }; }
  rules.addRow(["Контрольная / работа", "Дата", "Максимум баллов"]);
  for (const component of plan.components.filter(x => x.kind === "assessment")) rules.addRow([component.name, component.date ?? "Не назначена", Number(component.maximum)]);
  rules.addRow([]);
  for (const note of ["Заполняйте журнал: Был / Не был и + / -. Пустая клетка — отметка не выставлена.", "Не меняйте структуру таблицы. После заполнения импортируйте файл в журнал той же дисциплины."]) {
    const row = rules.addRow([note]);
    rules.mergeCells(row.number, 1, row.number, 3);
    row.height = 30;
    row.getCell(1).alignment = { wrapText: true };
  }
  rules.getRow(4).font = { bold: true };
  const buffer = await book.xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([new Uint8Array(buffer)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `Журнал — ${courseName.replace(/[\\/:*?"<>|]/g, "_")}.xlsx`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function readJournal(file: File, courseId: string, lessons: Lesson[]): Promise<ImportLesson[]> {
  const { Workbook } = await import("exceljs");
  const book = new Workbook();
  await book.xlsx.load(await file.arrayBuffer());
  const sheet = book.getWorksheet("Журнал");
  if (!sheet || sheet.getCell("A2").text !== courseId) throw new Error("Файл относится к другой дисциплине или не является формой журнала.");
  const result: ImportLesson[] = [];
  const lessonIds = new Set<string>();
  for (let column = 3; column <= sheet.columnCount; column += 2) {
    const [lessonId, version, kind] = sheet.getCell(2, column).text.split("|");
    const lesson = lessons.find(x => x.lessonId === lessonId);
    if (!lesson || lessonIds.has(lessonId) || !/^\d+$/.test(version) || kind !== "attendance" || sheet.getCell(2, column + 1).text !== `${lessonId}|${version}|activity`)
      throw new Error("В форме изменены столбцы занятий. Скачайте актуальный шаблон.");
    lessonIds.add(lessonId);
    const rows: ImportLesson["rows"] = [];
    const seen = new Set<string>();
    for (let rowNumber = 3; rowNumber <= sheet.rowCount; rowNumber++) {
      const studentId = sheet.getCell(rowNumber, 2).text;
      const student = lesson.rows.find(x => x.studentId === studentId);
      if (!student || seen.has(studentId)) throw new Error(`Строка ${rowNumber}: неизвестный или повторяющийся студент.`);
      seen.add(studentId);
      const rawAttendance = sheet.getCell(rowNumber, column).text.trim().toLowerCase();
      const rawActivity = sheet.getCell(rowNumber, column + 1).text.trim();
      const attendance = ({ "": "unmarked", "был": "present", "не был": "absent" } as Record<string, Attendance>)[rawAttendance];
      const activity = ({ "": "unmarked", "+": "plus", "-": "minus", "−": "minus" } as Record<string, Activity>)[rawActivity];
      if (!attendance || !activity) throw new Error(`Строка ${rowNumber}: допустимы Был, Не был, +, -, пустая клетка.`);
      if (attendance !== student.attendance || activity !== (student.activity ?? "unmarked")) {
        if (!lesson.canEdit) throw new Error(`Строка ${rowNumber}: занятие пока недоступно для редактирования.`);
        rows.push({ studentId, grade: student.grade, attendance, activity });
      }
    }
    if (rows.length) result.push({ lessonId, version: Number(version), rows });
  }
  return result;
}
