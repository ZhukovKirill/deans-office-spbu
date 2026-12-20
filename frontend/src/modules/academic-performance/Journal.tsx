import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { components } from "../../shared/schema";
import { ApiError } from "../../shared/api";
import { useSession } from "../../shared/session";
import { Button } from "../../components/ui/button";
import { SelectField } from "../../components/ui/primitives";
import { formatDay, dateKey, formatTime } from "../schedule/model";
import { loadStaffContext } from "../identity/staffContext";
import { useRemote, RequestFailure } from "./remote";
import { formatDate, formatSemesterLabel } from "./model";
import { loadJournal, saveJournal, loadPointPlan, importJournal, savePointScore, type PointPlan } from "./api";
import { exportJournal, readJournal, weightLabel } from "./journalWorkbook";
import { PointsEditor } from "./PointsEditor";

type JournalLesson = components["schemas"]["JournalLessonDto"];
type JournalRow = components["schemas"]["JournalRowDto"];
type JournalCourse = components["schemas"]["JournalCourseDto"];
type JournalResponse = components["schemas"]["JournalResponse"];
type JournalPoint = components["schemas"]["JournalPointDto"];
type Attendance = components["schemas"]["AttendanceMark"];
type PointComponent = PointPlan["components"][number];

const plusCount = (row: JournalRow) => Number(row.plusCount ?? (row.activity === "plus" ? 1 : 0));
const attendanceLabel = (attendance: Attendance) => attendance === "present" ? "Был" : attendance === "absent" ? "Не был" : "—";

export function Journal() {
  const [query, setQuery] = useSearchParams();
  const context = useRemote("staff-context", loadStaffContext);
  const session = useSession().session;
  const assignments = context.data?.assignments ?? [];
  const groups = context.data?.groups ?? [];
  const courseId = query.get("course") ?? "";
  const lessonLoad = useCallback((signal: AbortSignal) => loadJournal(courseId, signal), [courseId]);
  const teacherCourse = assignments.find(x => x.courseId === courseId);
  const journal = useRemote(teacherCourse ? courseId : "", lessonLoad);
  const planLoad = useCallback((signal: AbortSignal) => loadPointPlan(courseId, signal), [courseId]);
  const plan = useRemote(teacherCourse ? courseId : "", planLoad);
  const courseChoices: JournalCourse[] = assignments.map(x => ({
    courseId: x.courseId, courseName: x.courseName, groupId: x.groupId,
    groupName: groups.find(g => g.id === x.groupId)?.name ?? "Группа", semesterId: x.semesterId,
  }));
  const defaultCourseId = courseChoices[0]?.courseId;
  const canGrade = !!teacherCourse && !!session?.permissions.some(p => p.permission === "grades.write" && (p.groupId === teacherCourse.groupId || p.groupId == null));

  useEffect(() => {
    if (!courseId && defaultCourseId) setQuery({ view: "journal", course: defaultCourseId }, { replace: true });
  }, [courseId, defaultCourseId, setQuery]);

  return <div className="journal">
    {context.error ? <RequestFailure error={context.error} retry={context.retry} /> : !context.data ? <p role="status">Загружаем назначения…</p> : !assignments.length ? <p>Учебных назначений пока нет.</p> : null}
    {context.data && !!assignments.length && <SelectField id="journal-course" label="Группа и дисциплина" value={courseId} onChange={e => setQuery({ view: "journal", course: e.target.value })}>
      <option value="">Выберите назначение</option>
      {courseChoices.map(x => <option value={x.courseId} key={x.courseId}>{x.groupName} · {x.courseName} · {formatSemesterLabel(x.semesterId)}</option>)}
    </SelectField>}

    {teacherCourse && canGrade && <details className="journal-plan-details" key={"plan/" + courseId}>
      <summary>Настроить правила оценивания</summary>
      <PointsEditor courseId={courseId} key={courseId} onSaved={() => { plan.retry(); journal.retry(); }} />
    </details>}
    {teacherCourse && (journal.error
      ? <RequestFailure error={journal.error} retry={journal.retry} />
      : !journal.data ? <p role="status">Загружаем журнал…</p>
        : <JournalMatrix data={journal.data} courseId={courseId} courseName={teacherCourse.courseName} plan={plan.data} planError={!!plan.error} key={courseId} reload={() => { journal.retry(); plan.retry(); }} />)}
  </div>;
}

function JournalMatrix({ data, courseId, courseName, plan, planError, reload }: {
  data: JournalResponse;
  courseId: string;
  courseName: string;
  plan?: PointPlan;
  planError: boolean;
  reload: () => void;
}) {
  const [current, setCurrent] = useState(data);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const ordered = [...current.lessons].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
  const students = current.students ?? ordered[0]?.rows ?? [];
  const scores = current.scores ?? [];
  const canGrade = current.canGrade === true;
  const works = (plan?.components ?? []).filter(x => x.kind === "assessment" || x.kind === "final");
  const controlLessons = new Map(works.flatMap(work => {
    const lesson = work.date && ordered.find(x => !x.isCancelled && dateKey(new Date(x.startsAt)) === work.date);
    return lesson ? [[work.id, lesson] as const] : [];
  }));
  const lessonCount = ordered.filter(x => !x.isCancelled).length;

  useEffect(() => setCurrent(data), [data]);

  function begin() { setBusy(true); setError(""); setNotice(""); }
  function report(cause: unknown) {
    if (cause instanceof ApiError && cause.status === 409) {
      setError("Журнал или правила изменились. Загружаем актуальные данные…");
      reload();
    } else if (cause instanceof ApiError && cause.status === 403) {
      setError("Доступ к редактированию закрыт.");
    } else setError("Не удалось сохранить изменения. Проверьте значения и повторите попытку.");
  }

  async function saveCell(lesson: JournalLesson, row: JournalRow, attendance: Attendance, count: number) {
    if (busy || (attendance === row.attendance && count === plusCount(row))) return;
    if (!Number.isSafeInteger(count) || count < 0 || count > 2147483647) { setError("Введите целое неотрицательное количество плюсов."); return; }
    begin();
    try {
      await saveJournal(lesson.lessonId, { version: Number(lesson.version), rows: [{ studentId: row.studentId, grade: row.grade, attendance, plusCount: count }] });
      setCurrent(previous => ({ ...previous, lessons: previous.lessons.map(item => item.lessonId !== lesson.lessonId ? item : {
        ...item, version: Number(item.version) + 1,
        rows: item.rows.map(entry => entry.studentId !== row.studentId ? entry : { ...entry, attendance, plusCount: count, activity: count > 0 ? "plus" : "unmarked" }),
      }) }));
      setNotice("Отметка сохранена.");
    } catch (cause) { report(cause); }
    finally { setBusy(false); }
  }

  async function saveWork(studentId: string, work: PointComponent, points: number | null, score?: JournalPoint) {
    if (!plan || busy || points === (score?.points == null ? null : Number(score.points))) return;
    if (points !== null && (!Number.isFinite(points) || points < 0 || points > Number(work.maximum) || Math.round(points * 100) / 100 !== points)) {
      setError("Баллы должны быть от 0 до " + work.maximum + " (не более двух знаков после запятой)."); return;
    }
    begin();
    try {
      await savePointScore(studentId, courseId, work.id, { points, version: Number(score?.version ?? 0), planVersion: Number(plan.version) });
      setCurrent(previous => ({ ...previous, scores: [
        ...(previous.scores ?? []).filter(x => x.studentId !== studentId || x.componentId !== work.id),
        { studentId, componentId: work.id, points, version: Number(score?.version ?? 0) + 1 },
      ] }));
      setNotice("Баллы сохранены.");
    } catch (cause) { report(cause); }
    finally { setBusy(false); }
  }

  async function download() {
    if (!plan || busy) return;
    begin();
    try { await exportJournal(courseId, courseName, ordered, plan, students, canGrade ? scores : undefined); }
    catch { setError("Не удалось сформировать Excel. Попробуйте ещё раз."); }
    finally { setBusy(false); }
  }

  async function upload(file: File) {
    if (!plan || busy) return;
    begin();
    try {
      const updates = await readJournal(file, courseId, ordered, plan, students, scores);
      if (!updates.lessons.length && !updates.scores?.length) { setNotice("В форме нет новых отметок."); return; }
      await importJournal(courseId, updates);
      setCurrent(await loadJournal(courseId, new AbortController().signal));
      setNotice("Отметки и баллы из Excel сохранены.");
    } catch (cause) {
      if (cause instanceof ApiError) report(cause);
      else setError(cause instanceof Error ? cause.message : "Не удалось прочитать Excel.");
    } finally { setBusy(false); }
  }

  return <section className="academic-panel journal-matrix-panel" aria-label="Журнал занятий">
    <h2>Журнал занятий</h2>
    <div className="journal-file-actions">
      <Button type="button" variant="outline" disabled={busy || !plan} onClick={() => void download()}>Скачать форму Excel</Button>
      <Button type="button" variant="outline" disabled={busy || !plan} onClick={() => fileInput.current?.click()}>Загрузить заполненную форму</Button>
      <input ref={fileInput} type="file" accept=".xlsx" hidden onChange={event => {
        const file = event.target.files?.[0]; event.target.value = "";
        if (file) void upload(file);
      }} />
    </div>
    {plan ? <div className="journal-weight-notes">
      <p><strong>Посещение.</strong> {weightLabel(plan, "attendance", lessonCount)}</p>
      <p><strong>Работа на уроке.</strong> {weightLabel(plan, "activity", lessonCount)}</p>
    </div> : <p className="muted">{planError ? "Не удалось загрузить правила оценивания." : "Загружаем правила оценивания…"}</p>}
    {error && <p role="alert">{error}</p>}
    {notice && <p className="performance-save-success" role="status">{notice}</p>}
    {works.length > 0 && <div className="journal-assessments">
      <h3>Контрольные и итоговая аттестация</h3>
      <p className="muted">Укажите набранные баллы в пределах максимума работы. Пустое поле — результат ещё не выставлен.</p>
      <div className="journal-matrix-scroll" tabIndex={0} aria-label="Таблица баллов за работы">
        <table className="journal-matrix journal-work-matrix" aria-label="Баллы за работы">
          <thead><tr><th scope="col">Студент</th>{works.map(work => <th scope="col" key={work.id}>
            <span>{work.name}</span><small>{work.kind === "assessment" ? work.date ? formatDate(work.date) : "Дата не назначена" : "Итог"}</small><small>Максимум {work.maximum} баллов</small>
          </th>)}</tr></thead>
          <tbody>{students.map(student => <tr key={student.studentId}><th scope="row">{student.fullName}</th>
            {works.map(work => {
              const score = scores.find(x => x.studentId === student.studentId && x.componentId === work.id);
              const lesson = controlLessons.get(work.id);
              const mark = lesson?.rows.find(x => x.studentId === student.studentId);
              return <td key={work.id}><div className="journal-matrix-cell">{canGrade ? <input key={work.id + "/" + (score?.version ?? 0)} type="number" min="0" max={work.maximum} step="0.01" disabled={busy}
                aria-label={"Баллы: " + student.fullName + ", " + work.name} placeholder="—" defaultValue={score?.points ?? ""}
                onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }}
                onBlur={event => void saveWork(student.studentId, work, event.target.value === "" ? null : Number(event.target.value), score)} /> : score?.points ?? "—"}
                {lesson && mark && (lesson.canEdit ? <select aria-label={"Посещение контрольной: " + student.fullName + ", " + work.name} value={mark.attendance} disabled={busy} onChange={event => void saveCell(lesson, mark, event.target.value as Attendance, plusCount(mark))}>
                  <option value="unmarked">Посещение —</option><option value="present">Был</option><option value="absent">Не был</option>
                </select> : <small>{attendanceLabel(mark.attendance)}</small>)}
              </div></td>;
            })}</tr>)}</tbody>
        </table>
      </div>
    </div>}
    <h3>Посещение и работа на уроке</h3>
    <p className="muted">Можно поставить несколько плюсов за занятие или оставить поле пустым.</p>
    {ordered.length > 0 ? <div className="journal-matrix-scroll" tabIndex={0} aria-label="Таблица посещений и работы на занятиях">
      <table className="journal-matrix" aria-label="Посещение и работа на уроке">
        <thead><tr><th scope="col">Студент</th>{ordered.map(lesson => <th scope="col" key={lesson.lessonId}>
          <span>{formatDay(dateKey(new Date(lesson.startsAt)), { day: "2-digit", month: "2-digit" })}</span>
          <small>{formatTime(lesson.startsAt)} · {lesson.subject}</small>
          {lesson.readOnlyReason && <small className="journal-readonly-note">{lesson.readOnlyReason}</small>}
        </th>)}</tr></thead>
        <tbody>{students.map(student => <tr key={student.studentId}><th scope="row">{student.fullName}</th>{ordered.map(lesson => {
          const row = lesson.rows.find(item => item.studentId === student.studentId);
          if (!row) return <td key={lesson.lessonId}>—</td>;
          const day = formatDay(dateKey(new Date(lesson.startsAt)), { day: "2-digit", month: "2-digit" });
          const count = plusCount(row);
          const canEdit = lesson.canEdit && !busy;
          return <td key={lesson.lessonId}><div className="journal-matrix-cell">
            {lesson.canEdit ? <select aria-label={"Посещаемость " + row.fullName + ", " + day} value={row.attendance} disabled={!canEdit} onChange={event => void saveCell(lesson, row, event.target.value as Attendance, count)}>
              <option value="unmarked">—</option><option value="present">Был</option><option value="absent">Не был</option>
            </select> : <span>{attendanceLabel(row.attendance)}</span>}
            {lesson.canEdit ? <div className="journal-plus-control">
              <input key={row.studentId + "/" + lesson.version} type="number" min="0" step="1" disabled={!canEdit} defaultValue={count || ""} placeholder="—" aria-label={"Количество плюсов " + row.fullName + ", " + day}
                onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }} onBlur={event => void saveCell(lesson, row, row.attendance, Number(event.target.value))} />
              <Button type="button" variant="outline" disabled={!canEdit} aria-label={"Добавить плюс " + row.fullName + ", " + day} onClick={() => void saveCell(lesson, row, row.attendance, count + 1)}>+</Button>
            </div> : <span>{count ? "+" + count : "—"}</span>}
          </div></td>;
        })}</tr>)}</tbody>
      </table>
    </div> : <p>Занятий по этой дисциплине пока нет.</p>}
    {!students.length && <p>В группе пока нет студентов.</p>}
  </section>;
}
