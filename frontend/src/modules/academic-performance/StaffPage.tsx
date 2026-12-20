import { useCallback, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useSession } from "../../shared/session";
import { Journal } from "./Journal";
import { pointAssignments, PointsEditor } from "./PointsEditor";
import { loadStaffContext } from "../identity/staffContext";
import { Button } from "../../components/ui/button";
import { PageHeader, SelectField, Skeleton } from "../../components/ui/primitives";
import { EmptyState } from "../../shared/states";
import { ApiError } from "../../shared/api";
import {
  loadGroups,
  loadSemesters,
  loadStudents,
  loadStudentPerformance,
  saveResult,
  loadHistory,
  type ResultInput,
} from "./api";
import { RequestFailure, useRemote } from "./remote";
import { finalLabel, type Discipline } from "./model";
import { SemesterField } from "./SemesterField";
import "./performance.css";

export function StaffPage() {
  const [query] = useSearchParams();
  const { session } = useSession();
  const context = useRemote("staff-context", loadStaffContext);
  const canJournal = !!context.data?.roles.includes("Teacher") && !!context.data.assignments.length
    && !!session?.permissions.some(p => p.permission === "journal.write");
  const view = query.get("view");
  const journal = canJournal && view === "journal";
  const points = view === "points";
  const assignments = pointAssignments(context.data);
  return <div className="performance-staff">
    <PageHeader title={points ? "Баллы" : journal ? "Журнал" : "Успеваемость"} action={<div className="staff-links">
      {(journal || points) && <Button asChild variant="outline"><Link to="?view=finals">Итоговые оценки</Link></Button>}
      {!journal && canJournal && <Button asChild variant="outline"><Link to="?view=journal">Открыть журнал занятий</Link></Button>}
      {!points && !!assignments.length && <Button asChild variant="outline"><Link to="?view=points">Баллы</Link></Button>}
    </div>} />
    {context.error ? <RequestFailure error={context.error} retry={context.retry} />
      : !context.data ? <Skeleton />
        : points ? <PointsEditor context={context.data} assignments={assignments} />
          : journal ? <Journal /> : <FinalsPage />}
  </div>;
}
function FinalsPage() {
  const { session } = useSession();
  const context = useRemote("finals-staff-context", loadStaffContext);
  const groups = useRemote("groups", loadGroups);
  const catalog = useRemote("semesters", loadSemesters);
  const [groupId, setGroup] = useState("");
  const [studentId, setStudent] = useState("");
  const [term, setTerm] = useState<string | null>(null);
  const semesterId = term ?? catalog.data?.defaultSemesterId ?? "";
  const [courseId, setCourse] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<unknown>();
  const rosterLoad = useCallback(
    (signal: AbortSignal) => loadStudents(groupId, signal),
    [groupId],
  );
  const roster = useRemote(groupId, rosterLoad);
  const student = roster.data?.find((s) => s.id === studentId);
  const performanceLoad = useCallback(
    (signal: AbortSignal) =>
      loadStudentPerformance(studentId, semesterId, signal),
    [studentId, semesterId],
  );
  const performance = useRemote(
    student && semesterId ? studentId + "/" + semesterId : "",
    performanceLoad,
  );
  const discipline = performance.data?.disciplines.find(
    (d) => d.id === courseId,
  );
  const assigned = !!context.data?.roles.includes("Teacher") && !!context.data.assignments.some(
    a => a.courseId === discipline?.id && a.groupId === groupId,
  );
  const canWrite = assigned && !!session?.permissions.some(p => p.permission === "grades.write" && p.groupId === groupId);
  function clearMessage() {
    setSaved(false);
    setSaveError(undefined);
  }
  async function save(body: ResultInput) {
    if (busy || !student || !discipline) return;
    setBusy(true);
    clearMessage();
    try {
      await saveResult(student.id, discipline.id, body);
      setSaved(true);
      performance.retry();
    } catch (error) {
      setSaveError(error);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="performance-staff">
      <h2>Итоговые результаты</h2>
      <p className="muted">
        Выберите группу, студента и дисциплину. Для исправления результата укажите причину.
      </p>
      {groups.error ? (
        <RequestFailure
          error={groups.error}
          retry={groups.retry}
          title="Не удалось загрузить группы"
        />
      ) : catalog.error ? (
        <RequestFailure error={catalog.error} retry={catalog.retry} />
      ) : !groups.data || !catalog.data ? (
        <Skeleton label="Загружаем группы и семестры…" />
      ) : !groups.data.length ? (
        <EmptyState
          title="Группы пока не назначены"
          text="Для внесения результатов требуется разрешение на группу."
        />
      ) : !catalog.data.semesters.length ? (
        <EmptyState
          title="Семестров пока нет"
          text="Учебные данные ещё не добавлены."
        />
      ) : (
        <>
          <fieldset className="performance-selection" disabled={busy}>
            <legend className="sr-only">Выбор студента и дисциплины</legend>
            <SelectField
              id="staff-group"
              label="Группа"
              value={groupId}
              onChange={(e) => {
                setGroup(e.target.value);
                setStudent("");
                setCourse("");
                clearMessage();
              }}
            >
              <option value="">Выберите группу</option>
              {groups.data.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </SelectField>
            <SemesterField
              id="staff-semester"
              semesters={catalog.data.semesters}
              value={semesterId}
              onChange={(nextId) => {
                setTerm(nextId);
                setCourse("");
                clearMessage();
              }}
            />
            {groupId &&
              (roster.error ? (
                <RequestFailure
                  error={roster.error}
                  retry={roster.retry}
                  title="Не удалось загрузить студентов"
                />
              ) : !roster.data ? (
                <Skeleton label="Загружаем студентов…" />
              ) : !roster.data.length ? (
                <p>В этой группе пока нет студентов.</p>
              ) : (
                <SelectField
                  id="staff-student"
                  label="Студент"
                  value={studentId}
                  onChange={(e) => {
                    setStudent(e.target.value);
                    setCourse("");
                    clearMessage();
                  }}
                >
                  <option value="">Выберите студента</option>
                  {roster.data.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </SelectField>
              ))}
            {student &&
              (performance.error ? (
                <RequestFailure
                  error={performance.error}
                  retry={performance.retry}
                />
              ) : !performance.data ? (
                <Skeleton label="Загружаем успеваемость…" />
              ) : !performance.data.disciplines.length ? (
                <p>В этом семестре у группы пока нет дисциплин.</p>
              ) : (
                <SelectField
                  id="staff-course"
                  label="Дисциплина"
                  value={courseId}
                  onChange={(e) => {
                    setCourse(e.target.value);
                    clearMessage();
                  }}
                >
                  <option value="">Выберите дисциплину</option>
                  {performance.data.disciplines.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </SelectField>
              ))}
          </fieldset>
        {student && <p className="muted">Студент: {student.name}</p>}
        {saved && (
            <p className="performance-save-success" role="status">
              Результат сохранён. Студент увидит его в разделе успеваемости и на
              главной после обновления страницы.
            </p>
          )}
          {saveError instanceof ApiError &&
          (saveError.status === 401 || saveError.status === 403) ? (
            <RequestFailure error={saveError} retry={performance.retry} />
          ) : null}
          {saveError instanceof ApiError && saveError.status === 409 && saveError.code !== "final_attendance_required" && (
            <Button
              variant="outline"
              onClick={() => {
                clearMessage();
                performance.retry();
              }}
            >
              Обновить результаты
            </Button>
          )}
          {discipline && (
            <ResultEditor
              key={studentId + "/" + semesterId + "/" + discipline.id}
              discipline={discipline}
              busy={busy}
              onSave={save}
              error={saveError}
              canWrite={canWrite}
            />
          )}
          {discipline && student && canWrite && <Button asChild variant="outline">
            <Link to={"?" + new URLSearchParams({ view: "points", course: discipline.id, student: studentId })}>Баллы по дисциплине</Link>
          </Button>}
          {discipline && <History key={discipline.version} studentId={studentId} courseId={discipline.id} />}
        </>
      )}
    </div>
  );
}

function ResultEditor({
  discipline,
  busy,
  onSave,
  error,
  canWrite,
}: {
  discipline: Discipline;
  busy: boolean;
  onSave: (body: ResultInput) => Promise<void>;
  error: unknown;
  canWrite: boolean;
}) {
  const initial =
    discipline.final?.kind === "grade"
      ? String(discipline.final.value)
      : (discipline.final?.kind ?? "pending");
  const [value, setValue] = useState(initial);
  const [editing, setEditing] = useState(false);
  const [reason, setReason] = useState("");
  const correcting = discipline.final !== null;
  const allowed = canWrite;
  const isLocal = discipline.isLocal !== false;
  const attendanceRequired = error instanceof ApiError && error.code === "final_attendance_required";
  const message = error
    ? attendanceRequired
      ? "Подтвердите явку студента в разделе «Баллы», чтобы выставить проходной результат."
      : error instanceof ApiError && error.status === 400
      ? "Проверьте итог: экзамен — оценка от 2 до 5, зачёт — зачтено или не зачтено."
      : error instanceof ApiError && error.status === 409
        ? "Результат изменился или принадлежит внешнему источнику. Обновите данные перед повтором."
        : "Не удалось сохранить результат. Попробуйте ещё раз."
    : undefined;
  return (
    <form
      className="academic-panel performance-result-form"
      onSubmit={(e) => {
        e.preventDefault();
        const kind =
          value === "pending" || value === "credit" || value === "failed-credit"
            ? value
            : "grade";
        void onSave({ kind, value: kind === "grade" ? Number(value) : null, version: discipline.version ?? 0, reason: reason.trim() || null });
      }}
    >
      <h2>{discipline.name}</h2>
      <p>
        Текущий итог: <strong>{finalLabel(discipline.final)}</strong>
      </p>
      {discipline.grades.length > 0 && (
        <p>
          Текущие оценки: {discipline.grades.map((g) => g.value).join(", ")}
        </p>
      )}
      <SelectField
        id="staff-result"
        label="Итоговый результат"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        disabled={busy || !isLocal || !editing || !allowed}
        aria-invalid={!!message}
        aria-describedby={message ? "result-error" : undefined}
      >
        <option value="pending">Не выставлен</option>
        {discipline.assessment === "exam" ? (
          [2, 3, 4, 5].map((n) => (
            <option key={n} value={String(n)}>
              {n}
            </option>
          ))
        ) : (
          <>
            <option value="credit">Зачтено</option>
            <option value="failed-credit">Не зачтено</option>
          </>
        )}
      </SelectField>
      {!isLocal && (
        <p>
          Результат получен из внешнего источника и недоступен для ручного
          изменения.
        </p>
      )}
      {message && (
        <p id="result-error" role="alert">
          {message}
        </p>
      )}
      {!editing && isLocal && allowed && <Button type="button" variant="outline" onClick={() => setEditing(true)}>{correcting ? "Исправить результат" : "Внести результат"}</Button>}
      {editing && <label>Причина изменения{correcting ? " (обязательно)" : ""}<textarea className="staff-reason" value={reason} onChange={e => setReason(e.target.value)} required={correcting} maxLength={1000} disabled={busy} /></label>}
      {editing && allowed && <Button variant="primary" disabled={busy || !isLocal || (correcting && !reason.trim()) || (error instanceof ApiError && error.status === 409 && !attendanceRequired)} type="submit">
        {busy ? "Сохраняем…" : "Сохранить результат"}
      </Button>}
    </form>
  );
}
function History({ studentId, courseId }: { studentId: string; courseId: string }) {
  const load = useCallback((signal: AbortSignal) => loadHistory(studentId, courseId, signal), [studentId, courseId]);
  const history = useRemote(studentId + courseId, load);
  return <section className="academic-panel"><h2>История итогового результата</h2>{history.error ? <RequestFailure error={history.error} retry={history.retry} /> : !history.data ? <p role="status">Загружаем историю…</p> : !history.data.length ? <p>Изменений пока нет.</p> : history.data.map(item => <div className="staff-assignment" key={item.id}><p>{item.changedAt ? new Date(item.changedAt).toLocaleString("ru-RU") : "Дата не указана"} · Версия {item.version}</p><p>{item.previousValue ?? item.previousKind ?? "Не выставлен"} → {item.value ?? item.kind}</p><p>Преподаватель: {item.actorId}</p>{item.reason && <p>Причина: {item.reason}</p>}</div>)}</section>;
}
