import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { components } from "../../shared/schema";
import { ApiError } from "../../shared/api";
import { useSession } from "../../shared/session";
import { Button } from "../../components/ui/button";
import { SelectField, Skeleton } from "../../components/ui/primitives";
import { formatDay, dateKey, formatTime } from "../schedule/model";
import { loadStaffContext } from "../identity/staffContext";
import { useRemote, RequestFailure } from "./remote";
import { formatSemesterLabel } from "./model";
import { loadJournal, saveJournal, loadPointPlan, importJournal, type PointPlan } from "./api";
import { activityText, exportJournal, readJournal, weightLabel } from "./journalWorkbook";

type JournalLesson = components["schemas"]["JournalLessonDto"];
type JournalRow = components["schemas"]["JournalRowDto"];
type JournalCourse = components["schemas"]["JournalCourseDto"];
type Attendance = components["schemas"]["AttendanceMark"];
type Activity = components["schemas"]["ActivityMark"];

export function Journal() {
  const [query, setQuery] = useSearchParams();
  const context = useRemote("staff-context", loadStaffContext);
  const assignments = context.data?.assignments ?? [];
  const groups = context.data?.groups ?? [];
  const courseId = query.get("course") ?? "";
  const lessonLoad = useCallback((signal: AbortSignal) => loadJournal(courseId, signal), [courseId]);
  const teacherCourse = assignments.find(x => x.courseId === courseId);
  const selectedCourse = teacherCourse ? {
    ...teacherCourse,
    groupName: groups.find(g => g.id === teacherCourse.groupId)?.name ?? "Группа",
  } : undefined;
  const journal = useRemote(selectedCourse ? courseId : "", lessonLoad);
  const planLoad = useCallback((signal: AbortSignal) => loadPointPlan(courseId, signal), [courseId]);
  const plan = useRemote(selectedCourse ? courseId : "", planLoad);
  const lessons = journal.data?.lessons ?? [];
  const courseChoices: JournalCourse[] = assignments.map(x => ({
      courseId: x.courseId,
      courseName: x.courseName,
      groupId: x.groupId,
      groupName: groups.find(g => g.id === x.groupId)?.name ?? "Группа",
      semesterId: x.semesterId,
    }));
  const defaultCourseId = courseChoices[0]?.courseId;

  useEffect(() => {
    if (!courseId && defaultCourseId) {
      setQuery({ view: "journal", course: defaultCourseId }, { replace: true });
    }
  }, [courseId, defaultCourseId, setQuery]);

  return <div className="journal">
    {context.error ? <RequestFailure error={context.error} retry={context.retry} /> : !context.data ? <p role="status">Загружаем назначения…</p> : !assignments.length ? <p>Учебных назначений пока нет.</p> : null}
    {context.data && !!assignments.length && <SelectField id="journal-course" label="Группа и дисциплина" value={courseId} onChange={e => setQuery({ view: "journal", course: e.target.value })}>
        <option value="">Выберите назначение</option>
        {courseChoices.map(x => <option value={x.courseId} key={x.courseId}>{x.groupName} · {x.courseName} · {formatSemesterLabel(x.semesterId)}</option>)}
      </SelectField>}

    {selectedCourse && (journal.error
      ? <RequestFailure error={journal.error} retry={journal.retry} />
      : !journal.data ? <p role="status">Загружаем журнал…</p>
        : <>
          {!lessons.length
            ? <p>Занятий по этой дисциплине пока нет.</p>
            : <JournalMatrix lessons={lessons} courseId={courseId} courseName={selectedCourse.courseName} plan={plan.data} planError={!!plan.error} key={courseId} reload={journal.retry} />}
        </>)}
  </div>;
}

function JournalMatrix({ lessons, courseId, courseName, plan, planError, reload }: {
  lessons: JournalLesson[];
  courseId: string;
  courseName: string;
  plan?: PointPlan;
  planError: boolean;
  reload: () => void;
}) {
  const [currentLessons, setCurrentLessons] = useState(lessons);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [correction, setCorrection] = useState<{ lesson: JournalLesson; row: JournalRow; grade: string; reason: string } | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const ordered = [...currentLessons].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
  const students = ordered[0]?.rows ?? [];
  const session = useSession().session;
  const canTeach = !!session?.roles.includes("Teacher");
  const lessonCount = ordered.filter(x => !x.isCancelled).length;

  useEffect(() => setCurrentLessons(lessons), [lessons]);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (correction && !element.open) element.showModal();
    else if (!correction && element.open) element.close();
  }, [correction]);

  async function saveCell(lesson: JournalLesson, row: JournalRow, grade: number | null, attendance: Attendance, reason?: string, activity?: Activity) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await saveJournal(lesson.lessonId, {
        version: Number(lesson.version),
        rows: [{ studentId: row.studentId, grade, attendance, ...(reason === undefined ? {} : { reason }), ...(activity === undefined ? {} : { activity }) }],
      });
      setCurrentLessons(previous => previous.map(item => item.lessonId !== lesson.lessonId ? item : {
        ...item,
        version: Number(item.version) + 1,
        rows: item.rows.map(entry => entry.studentId !== row.studentId ? entry : {
          ...entry,
          grade,
          attendance,
          ...(activity === undefined ? {} : { activity }),
          ...(reason === undefined ? {} : { correctionReason: reason.trim() }),
        }),
      }));
      setNotice(grade !== row.grade
        ? row.grade !== null ? "Оценка исправлена. Студент получит уведомление." : "Оценка выставлена. Студент получит уведомление."
        : activity === undefined ? "Посещаемость сохранена." : "Работа на уроке сохранена.");
      setCorrection(null);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) {
        setError("Журнал изменился. Загружаем актуальные данные…");
        setCorrection(null);
        reload();
      } else if (cause instanceof ApiError && cause.status === 403) {
        setError("Доступ к редактированию этого занятия закрыт.");
      } else {
        setError("Не удалось сохранить изменения. Попробуйте ещё раз.");
      }
    } finally {
      setBusy(false);
    }
  }

  const attendanceLabel = (attendance: Attendance) => attendance === "present" ? "Был" : attendance === "absent" ? "Не был" : "—";

  async function download() {
    if (!plan || busy) return;
    setBusy(true); setError("");
    try { await exportJournal(courseId, courseName, ordered, plan); }
    catch { setError("Не удалось сформировать Excel. Попробуйте ещё раз."); }
    finally { setBusy(false); }
  }

  async function upload(file: File) {
    setBusy(true); setError(""); setNotice("");
    try {
      const updates = await readJournal(file, courseId, ordered);
      if (!updates.length) { setNotice("В форме нет новых отметок."); return; }
      await importJournal(courseId, { lessons: updates });
      setNotice("Отметки из Excel сохранены.");
      reload();
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.status === 409 ? "Журнал изменился. Скачайте актуальную форму и повторите импорт." : "Не удалось импортировать отметки. Проверьте права и форму." : cause instanceof Error ? cause.message : "Не удалось прочитать Excel.");
    } finally { setBusy(false); }
  }

  return <>
    <section className="academic-panel journal-matrix-panel" aria-label="Оценки по занятиям">
      <h2>Оценки и посещаемость</h2>
      <p className="muted">Чтобы исправить оценку, нажмите на неё и укажите причину изменения.</p>
      {canTeach && <div className="journal-file-actions">
        <Button type="button" variant="outline" disabled={busy || !plan} onClick={() => void download()}>Скачать форму Excel</Button>
        <Button type="button" variant="outline" disabled={busy} onClick={() => fileInput.current?.click()}>Загрузить заполненную форму</Button>
        <input ref={fileInput} type="file" accept=".xlsx" hidden onChange={event => {
          const file = event.target.files?.[0]; event.target.value = "";
          if (file) void upload(file);
        }} />
      </div>}
      {plan ? <>
        <div className="journal-weight-notes">
          <p><strong>Посещение.</strong> {weightLabel(plan, "attendance", lessonCount)}</p>
          <p><strong>Работа на уроке.</strong> {weightLabel(plan, "activity", lessonCount)}</p>
        </div>
        {plan.components.some(x => x.kind === "assessment") && <div className="journal-assessments"><h3>Контрольные и другие работы</h3>
          {plan.components.filter(x => x.kind === "assessment").map(x => <p key={x.id}>{x.name} · {x.date ? new Date(x.date + "T00:00:00Z").toLocaleDateString("ru-RU", { timeZone: "UTC" }) : "Дата не назначена"} · <strong>{x.maximum} баллов</strong></p>)}
        </div>}
      </> : <p className="muted">{planError ? "Не удалось загрузить правила оценивания." : "Загружаем правила оценивания…"}</p>}
      {error && !correction && <p role="alert">{error}</p>}
      {notice && <p className="performance-save-success" role="status">{notice}</p>}
      <div className="journal-matrix-scroll" tabIndex={0} aria-label="Таблица оценок; прокручивается по горизонтали">
        <table className="journal-matrix" aria-label="Оценки по занятиям">
          <thead><tr>
            <th scope="col">Студент</th>
            {ordered.map(lesson => <th scope="col" key={lesson.lessonId}>
              <span>{formatDay(dateKey(new Date(lesson.startsAt)), { day: "2-digit", month: "2-digit" })}</span>
              <small>{formatTime(lesson.startsAt)} · {lesson.subject}</small>
              {lesson.readOnlyReason && <small className="journal-readonly-note">{lesson.readOnlyReason}</small>}
              {lesson.isCancelled && !lesson.readOnlyReason && <small>Отменено</small>}
            </th>)}
          </tr></thead>
          <tbody>
            {students.map(student => <tr key={student.studentId}>
              <th scope="row">{student.fullName}</th>
              {ordered.map(lesson => {
                const row = lesson.rows.find(item => item.studentId === student.studentId) ?? student;
                const grade = row.grade === null ? null : Number(row.grade);
                const day = formatDay(dateKey(new Date(lesson.startsAt)), { day: "2-digit", month: "2-digit" });
                const canEdit = lesson.canEdit && !busy;
                return <td key={lesson.lessonId}>
                  <div className="journal-matrix-cell">
                    {canTeach && grade === null && canEdit
                      ? <select aria-label={`Оценка ${row.fullName}, ${day}`} value="" onChange={event => void saveCell(lesson, row, Number(event.target.value), row.attendance)}>
                        <option value="" disabled>Выбрать</option>{[2, 3, 4, 5].map(value => <option key={value} value={value}>{value}</option>)}
                      </select>
                      : canTeach && grade !== null && canEdit
                        ? <Button type="button" variant="outline" className="journal-grade-button" aria-label={`Исправить оценку ${row.fullName}, ${day}: ${grade}`} onClick={() => { setError(""); setCorrection({ lesson, row, grade: String(grade), reason: "" }); }}>{grade}</Button>
                        : grade === null ? <span className="journal-grade-empty">—</span> : <strong className="journal-grade-value">{grade}</strong>}
                    {row.correctionReason && <small className="journal-correction-note" title={`Причина последнего исправления: ${row.correctionReason}`}>Исправлена</small>}
                    {canTeach && canEdit
                      ? <select aria-label={`Посещаемость ${row.fullName}, ${day}`} value={row.attendance} onChange={event => void saveCell(lesson, row, grade, event.target.value as Attendance)}>
                        <option value="unmarked">Не указано</option><option value="present">Был</option><option value="absent">Не был</option>
                      </select>
                      : <span className="journal-attendance-value">{attendanceLabel(row.attendance)}</span>}
                    {canTeach && canEdit
                      ? <select aria-label={`Работа на уроке ${row.fullName}, ${day}`} value={row.activity ?? "unmarked"} onChange={event => void saveCell(lesson, row, grade, row.attendance, undefined, event.target.value as Activity)}>
                        <option value="unmarked">Работа: —</option><option value="plus">+</option><option value="minus">−</option>
                      </select>
                      : <span className="journal-attendance-value">Работа: {activityText(row.activity) || "—"}</span>}
                  </div>
                </td>;
              })}
            </tr>)}
          </tbody>
        </table>
      </div>
      {!students.length && <p>В группе пока нет студентов.</p>}
    </section>

    <dialog ref={dialog} className="journal-correction-dialog" aria-labelledby="journal-correction-title"
      onCancel={event => { event.preventDefault(); setCorrection(null); }} onClose={() => setCorrection(null)}>
      {correction && <form onSubmit={event => {
        event.preventDefault();
        if (!correction.reason.trim()) return;
        void saveCell(correction.lesson, correction.row, Number(correction.grade), correction.row.attendance, correction.reason);
      }}>
        <h2 id="journal-correction-title">Исправить оценку</h2>
        <p>{correction.row.fullName} · {courseName} · {formatDay(dateKey(new Date(correction.lesson.startsAt)), { day: "numeric", month: "long", year: "numeric" })}</p>
        <SelectField id="journal-correction-grade" label="Новая оценка" value={correction.grade} onChange={event => setCorrection({ ...correction, grade: event.target.value })}>
          {[2, 3, 4, 5].map(value => <option key={value} value={value}>{value}</option>)}
        </SelectField>
        <label className="journal-correction-reason" htmlFor="journal-correction-reason">Причина исправления
          <textarea id="journal-correction-reason" required minLength={1} maxLength={1000} value={correction.reason} onChange={event => setCorrection({ ...correction, reason: event.target.value })} />
        </label>
        {error && <p role="alert">{error}</p>}
        <div className="journal-correction-actions">
          <Button type="button" variant="outline" onClick={() => setCorrection(null)}>Отмена</Button>
          <Button type="submit" variant="primary" disabled={busy || !correction.reason.trim() || Number(correction.grade) === correction.row.grade}>{busy ? "Сохраняем…" : "Сохранить исправление"}</Button>
        </div>
      </form>}
    </dialog>
  </>;
}
