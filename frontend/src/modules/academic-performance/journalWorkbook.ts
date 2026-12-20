import type { components } from "../../shared/schema";
import type { PointPlan } from "./api";

type Lesson = components["schemas"]["JournalLessonDto"];
type ImportRequest = components["schemas"]["JournalImportRequest"];
type ImportLesson = components["schemas"]["JournalImportLesson"];
type Attendance = components["schemas"]["AttendanceMark"];
type Student = components["schemas"]["JournalStudentDto"];
type Score = components["schemas"]["JournalPointDto"];

export const attendanceText = (mark: Attendance) => mark === "present" ? "Был" : mark === "absent" ? "Не был" : "";
const plusCount = (row?: Lesson["rows"][number]) => Number(row?.plusCount ?? (row?.activity === "plus" ? 1 : 0));
const assessable = (plan: PointPlan) => plan.components.filter(x => x.kind === "assessment" || x.kind === "final");

export function weightLabel(plan: PointPlan, kind: string, lessonCount: number) {
  const component = plan.components.find(x => x.kind === kind);
  if (!component) return "Не влияет на оценку";
  if (!lessonCount) return component.maximum + " баллов за семестр · занятия пока не назначены";
  return new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 4 }).format(Number(component.maximum) / lessonCount) +
    " балла за " + (kind === "activity" ? "плюс" : "занятие") + " · максимум " + component.maximum + " за семестр";
}

export async function exportJournal(courseId: string, courseName: string, lessons: Lesson[], plan: PointPlan, students: Student[], scores?: Score[]) {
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
  for (const [index, lesson] of active.entries()) {
    const column = 3 + index * 2;
    const date = new Intl.DateTimeFormat("ru-RU", { timeZone: "Europe/Moscow", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(lesson.startsAt));
    sheet.getCell(1, column).value = date + "\nПосещение";
    sheet.getCell(1, column + 1).value = date + "\nКоличество плюсов";
    sheet.getCell(2, column).value = lesson.lessonId + "|" + lesson.version + "|attendance";
    sheet.getCell(2, column + 1).value = lesson.lessonId + "|" + lesson.version + "|activity";
    sheet.getColumn(column).width = 20;
    sheet.getColumn(column + 1).width = 23;
    for (const [studentIndex, student] of students.entries()) {
      const row = 3 + studentIndex;
      const mark = lesson.rows.find(x => x.studentId === student.studentId);
      const attendance = sheet.getCell(row, column);
      attendance.value = attendanceText(mark?.attendance ?? "unmarked");
      attendance.dataValidation = { type: "list", allowBlank: true, formulae: ['"Был,Не был"'], showErrorMessage: true, error: "Выберите Был или Не был" };
      const activity = sheet.getCell(row, column + 1);
      activity.value = plusCount(mark) || null;
      activity.dataValidation = { type: "whole", operator: "greaterThanOrEqual", allowBlank: true, formulae: [0], showErrorMessage: true, error: "Введите количество плюсов, например 2" };
    }
  }
  students.forEach((student, index) => {
    sheet.getCell(index + 3, 1).value = student.fullName;
    sheet.getCell(index + 3, 2).value = student.studentId;
  });
  const styleHeader = (worksheet: typeof sheet) => {
    worksheet.getRow(1).height = 55;
    worksheet.getRow(1).eachCell(cell => {
      cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF384C63" } };
      cell.alignment = { vertical: "middle", wrapText: true };
    });
  };
  styleHeader(sheet);
  const rules = book.addWorksheet("Работы и правила");
  rules.columns = [{ width: 46 }, { width: 22 }, { width: 24 }];
  rules.addRow(["Дисциплина", courseName]);
  rules.addRow(["Посещение", weightLabel(plan, "attendance", active.length)]);
  rules.addRow(["Работа на уроке", weightLabel(plan, "activity", active.length)]);
  rules.mergeCells("B1:C1"); rules.mergeCells("B2:C2"); rules.mergeCells("B3:C3");
  for (let row = 1; row <= 3; row++) { rules.getRow(row).height = 30; rules.getCell(row, 2).alignment = { wrapText: true, vertical: "middle" }; }
  rules.addRow(["Контрольная / работа", "Дата", "Максимум баллов"]);
  for (const work of assessable(plan)) rules.addRow([work.name, work.date ?? "Не назначена", Number(work.maximum)]);
  rules.addRow([]);
  for (const note of ["Заполняйте журнал: Был / Не был и количество плюсов (например 1 или 3). Пустая клетка — отметка не выставлена.", "На листе Баллы укажите баллы по каждому студенту. Пустая клетка — результат не выставлен.", "Не меняйте структуру таблицы. Импортируйте готовый файл в журнал той же дисциплины."]) {
    const row = rules.addRow([note]);
    rules.mergeCells(row.number, 1, row.number, 3);
    row.height = 30;
    row.getCell(1).alignment = { wrapText: true };
  }
  rules.getRow(4).font = { bold: true };
  if (scores !== undefined) {
    const workSheet = book.addWorksheet("Баллы", { views: [{ state: "frozen", xSplit: 2, ySplit: 2 }] });
    workSheet.getCell("A1").value = courseName;
    workSheet.getCell("A2").value = courseId;
    workSheet.getCell("B1").value = "ID студента";
    workSheet.getCell("B2").value = String(plan.version);
    workSheet.getColumn(1).width = 38;
    workSheet.getColumn(2).hidden = true;
    workSheet.getRow(2).hidden = true;
    for (const [index, work] of assessable(plan).entries()) {
      const column = 3 + index * 2;
      workSheet.getCell(1, column).value = work.name + "\n" + (work.date ?? "Дата не назначена") + "\nиз " + work.maximum + " баллов";
      workSheet.getCell(2, column).value = work.id;
      workSheet.getCell(2, column + 1).value = "version";
      workSheet.getColumn(column).width = 26;
      workSheet.getColumn(column + 1).hidden = true;
      for (const [studentIndex, student] of students.entries()) {
        const row = 3 + studentIndex;
        const score = scores.find(x => x.studentId === student.studentId && x.componentId === work.id);
        const cell = workSheet.getCell(row, column);
        cell.value = score?.points == null ? null : Number(score.points);
        cell.dataValidation = { type: "decimal", operator: "between", allowBlank: true, formulae: [0, Number(work.maximum)], showErrorMessage: true, error: "Баллы должны быть в пределах максимума работы" };
        workSheet.getCell(row, column + 1).value = String(score?.version ?? 0);
      }
    }
    students.forEach((student, index) => {
      workSheet.getCell(index + 3, 1).value = student.fullName;
      workSheet.getCell(index + 3, 2).value = student.studentId;
    });
    styleHeader(workSheet);
    workSheet.getRow(1).height = 64;
  }
  const buffer = await book.xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([new Uint8Array(buffer)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "Журнал — " + courseName.replace(/[\\/:*?"<>|]/g, "_") + ".xlsx";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function readJournal(file: File, courseId: string, lessons: Lesson[], plan: PointPlan, students: Student[], scores: Score[]): Promise<ImportRequest> {
  const { Workbook } = await import("exceljs");
  const book = new Workbook();
  await book.xlsx.load(await file.arrayBuffer());
  const sheet = book.getWorksheet("Журнал");
  if (!sheet || sheet.getCell("A2").text !== courseId) throw new Error("Файл относится к другой дисциплине или не является формой журнала.");
  const result: ImportRequest = { lessons: [], scores: [], planVersion: Number(plan.version) };
  const lessonIds = new Set<string>();
  for (let column = 3; column <= sheet.columnCount; column += 2) {
    const [lessonId, version, kind] = sheet.getCell(2, column).text.split("|");
    const lesson = lessons.find(x => x.lessonId === lessonId);
    if (!lesson || lessonIds.has(lessonId) || !/^\d+$/.test(version) || kind !== "attendance" || sheet.getCell(2, column + 1).text !== lessonId + "|" + version + "|activity")
      throw new Error("В форме изменены столбцы занятий. Скачайте актуальный шаблон.");
    lessonIds.add(lessonId);
    const rows: ImportLesson["rows"] = [];
    const seen = new Set<string>();
    for (let rowNumber = 3; rowNumber <= sheet.rowCount; rowNumber++) {
      const studentId = sheet.getCell(rowNumber, 2).text;
      const student = lesson.rows.find(x => x.studentId === studentId);
      if (!student || seen.has(studentId)) throw new Error("Строка " + rowNumber + ": неизвестный или повторяющийся студент.");
      seen.add(studentId);
      const rawAttendance = sheet.getCell(rowNumber, column).text.trim().toLowerCase();
      const rawActivity = sheet.getCell(rowNumber, column + 1).text.trim();
      const attendance = new Map<string, Attendance>([["", "unmarked"], ["был", "present"], ["не был", "absent"]]).get(rawAttendance);
      const count = /^\++$/.test(rawActivity) ? rawActivity.length : rawActivity === "" ? 0 : /^\d+$/.test(rawActivity) ? Number(rawActivity) : NaN;
      if (!attendance || !Number.isSafeInteger(count) || count < 0 || count > 2147483647) throw new Error("Строка " + rowNumber + ": допустимы Был, Не был, количество плюсов или пустая клетка.");
      if (attendance !== student.attendance || count !== plusCount(student)) {
        if (!lesson.canEdit) throw new Error("Строка " + rowNumber + ": занятие пока недоступно для редактирования.");
        rows.push({ studentId, grade: student.grade, attendance, plusCount: count });
      }
    }
    if (rows.length) result.lessons.push({ lessonId, version: Number(version), rows });
  }
  const workSheet = book.getWorksheet("Баллы");
  if (workSheet) {
    if (workSheet.getCell("A2").text !== courseId || workSheet.getCell("B2").text !== String(plan.version)) throw new Error("Правила оценивания изменились. Скачайте актуальный шаблон.");
    const seenWorks = new Set<string>();
    for (let column = 3; column <= workSheet.columnCount; column += 2) {
      const workId = workSheet.getCell(2, column).text;
      const work = assessable(plan).find(x => x.id === workId);
      if (!work || seenWorks.has(workId) || workSheet.getCell(2, column + 1).text !== "version") throw new Error("В форме изменены столбцы работ.");
      seenWorks.add(workId);
      const seen = new Set<string>();
      for (let row = 3; row <= workSheet.rowCount; row++) {
        const studentId = workSheet.getCell(row, 2).text;
        if (!students.some(x => x.studentId === studentId) || seen.has(studentId)) throw new Error("Строка " + row + ": неизвестный или повторяющийся студент.");
        seen.add(studentId);
        const raw = workSheet.getCell(row, column).text.trim().replace(",", ".");
        const version = workSheet.getCell(row, column + 1).text;
        const points = raw === "" ? null : /^\d+(\.\d{1,2})?$/.test(raw) ? Number(raw) : NaN;
        if (!/^\d+$/.test(version) || (points !== null && (!Number.isFinite(points) || points < 0 || points > Number(work.maximum)))) throw new Error("Строка " + row + ": баллы должны быть от 0 до " + work.maximum + ".");
        const score = scores.find(x => x.studentId === studentId && x.componentId === workId);
        if (points !== (score?.points == null ? null : Number(score.points)))
          result.scores!.push({ studentId, componentId: workId, points, version: Number(version) });
      }
    }
  }
  return result;
}
