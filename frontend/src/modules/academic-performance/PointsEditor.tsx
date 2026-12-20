import { useCallback, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { Button } from "../../components/ui/button";
import { SelectField, Skeleton, TextField } from "../../components/ui/primitives";
import { ApiError } from "../../shared/api";
import { EmptyState } from "../../shared/states";
import { loadStaffContext } from "../identity/staffContext";
import {
  loadPointPlan, loadStaffPointProgress, loadStudents, saveFinalAttendance, savePointPlan, savePointScore,
  type PointPlan, type PointPlanInput, type StaffPointProgress,
} from "./api";
import { formatSemesterLabel } from "./model";
import { assessmentName, formatPoints, PointScaleTable, PointStanding } from "./PointRules";
import { RequestFailure, useRemote } from "./remote";

type StaffContext = Awaited<ReturnType<typeof loadStaffContext>>;
type Assignment = StaffContext["assignments"][number];
type WorkKind = "assessment" | "attendance" | "final";
type DraftWork = { key: string; id: string | null; name: string; kind: WorkKind; maximum: string };

export function pointAssignments(context: StaffContext | undefined) {
  if (!context?.roles.includes("Teacher")) return [];
  const allowedGroups = new Set(context.groups.filter(group => group.actions.includes("grades.write")).map(group => group.id));
  return context.assignments.filter(assignment => allowedGroups.has(assignment.groupId));
}

export function PointsEditor({ context, assignments }: { context: StaffContext; assignments: Assignment[] }) {
  const [query, setQuery] = useSearchParams();
  const courseId = query.get("course") ?? "";
  const selected = assignments.find(assignment => assignment.courseId === courseId);
  if (!assignments.length) return <EmptyState title="Нет дисциплин для настройки" text="Здесь появятся ваши дисциплины с правом выставлять баллы." />;

  return <div className="points-workspace">
    <section className="academic-panel">
      <SelectField id="point-course" label="Дисциплина и группа" value={selected?.courseId ?? ""}
        onChange={event => {
          const course = event.target.value;
          setQuery(course ? { view: "points", course } : { view: "points" });
        }}>
        <option value="">Выберите дисциплину</option>
        {assignments.map(assignment => <option key={assignment.id} value={assignment.courseId}>
          {assignment.courseName} · {context.groups.find(group => group.id === assignment.groupId)?.name}
          {" · "}{formatSemesterLabel(assignment.semesterId)}
        </option>)}
      </SelectField>
    </section>
    {selected && <CoursePoints key={selected.courseId} assignment={selected} />}
  </div>;
}

function CoursePoints({ assignment }: { assignment: Assignment }) {
  const [query, setQuery] = useSearchParams();
  const { courseId, groupId } = assignment;
  const studentId = query.get("student") ?? "";
  const getPlan = useCallback((signal: AbortSignal) => loadPointPlan(courseId, signal), [courseId]);
  const getRoster = useCallback((signal: AbortSignal) => loadStudents(groupId, signal), [groupId]);
  const remotePlan = useRemote(courseId, getPlan);
  const roster = useRemote(groupId, getRoster);
  const [updatedPlan, setUpdatedPlan] = useState<PointPlan>();
  const [confirmedScore, setConfirmedScore] = useState(false);
  const [notice, setNotice] = useState("");
  const plan = updatedPlan ?? remotePlan.data;
  const student = roster.data?.find(item => item.id === studentId);
  function reloadPlan() {
    setUpdatedPlan(undefined);
    remotePlan.retry();
  }
  if (remotePlan.error) return <RequestFailure error={remotePlan.error} retry={reloadPlan} title="Не удалось загрузить схему оценивания" />;
  if (!plan) return <Skeleton label="Загружаем схему оценивания…" />;

  return <>
    <PointPlanForm key={String(plan.version)} plan={plan} locked={plan.structureLocked || confirmedScore}
      onConflict={reloadPlan} onSave={async input => {
        const published = await savePointPlan(courseId, input);
        setUpdatedPlan(published);
        setNotice("Схема оценивания сохранена.");
      }} />
    <p className="points-notice" role="status">{notice}</p>
    {Number(plan.version) > 0 && <section className="academic-panel points-panel" aria-labelledby="student-points-heading">
      <h2 id="student-points-heading">Баллы студента</h2>
      {roster.error ? <RequestFailure error={roster.error} retry={roster.retry} title="Не удалось загрузить студентов" />
        : roster.data ? <SelectField id="point-student" label="Студент" value={student?.id ?? ""}
          onChange={event => {
            const student = event.target.value;
            setQuery(student ? { view: "points", course: courseId, student } : { view: "points", course: courseId });
          }}>
          <option value="">Выберите студента</option>
          {roster.data.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </SelectField> : <Skeleton label="Загружаем список студентов…" />}
      {student && <StudentMarks key={`${student.id}/${plan.version}`} studentId={student.id} plan={plan}
        onScored={() => setConfirmedScore(true)} onPlanChanged={reloadPlan} />}
    </section>}
  </>;
}

function createWork(name: string, maximum: string, kind: WorkKind = "assessment"): DraftWork {
  return { key: crypto.randomUUID(), id: null, name, maximum, kind };
}

function PointPlanForm({ plan, locked, onSave, onConflict }: {
  plan: PointPlan;
  locked: boolean;
  onSave: (input: PointPlanInput) => Promise<void>;
  onConflict: () => void;
}) {
  const assessment = assessmentName(plan.assessment);
  const [rows, setRows] = useState<DraftWork[]>(() => plan.components.length
    ? plan.components.map(item => ({ ...item, key: item.id, kind: item.kind as WorkKind, maximum: String(item.maximum) }))
    : [createWork("Контрольная работа 1", "20"), createWork("Контрольная работа 2", "20"),
      createWork(plan.assessment === "credit" ? "Зачёт" : "Экзамен", "60", "final")]);
  const [requiresAttendance, setRequiresAttendance] = useState(plan.requiresFinalAttendance);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [conflict, setConflict] = useState(false);
  const total = rows.reduce((sum, item) => sum + Math.round(Number(item.maximum) * 100), 0);
  const finals = rows.filter(item => item.kind === "final").reduce((sum, item) => sum + Math.round(Number(item.maximum) * 100), 0);
  const attendanceCount = rows.filter(item => item.kind === "attendance").length;
  const valid = total === 10000 && attendanceCount <= 1 && rows.every(item => {
    const maximum = Number(item.maximum);
    return item.name.trim() && maximum > 0 && maximum <= 100 && /^\d+(?:\.\d{0,2})?$/.test(item.maximum);
  });
  function update(key: string, change: Partial<DraftWork>) {
    setRows(items => items.map(item => item.key === key ? { ...item, ...change } : item));
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!valid || busy || conflict) return;
    setBusy(true);
    setProblem("");
    try {
      await onSave({
        version: Number(plan.version),
        requiresFinalAttendance: requiresAttendance,
        components: rows.map(item => ({ id: item.id, name: item.name, kind: item.kind, maximum: Number(item.maximum),
          isAttendance: item.kind === "attendance" })),
      });
    } catch (error) {
      const stale = error instanceof ApiError && error.status === 409;
      setConflict(stale);
      setProblem(stale ? "Схема изменилась или по ней уже выставили баллы. Загрузите текущую версию."
        : "Не удалось сохранить схему оценивания. Проверьте данные и повторите попытку.");
    } finally { setBusy(false); }
  }
  return <section className="academic-panel points-panel" aria-labelledby="course-points-heading">
    <div className="academic-points-heading">
      <h2 id="course-points-heading">Схема оценивания</h2>
      <strong>{formatPoints(total / 100)} из 100</strong>
    </div>
    <p className="muted">Укажите работы и максимальный балл за каждую. Студенты увидят схему после сохранения.</p>
    {locked && <p className="muted">По дисциплине уже выставляли баллы. Можно менять названия работ и требование явки.</p>}
    <form className="points-form" onSubmit={submit}>
      <fieldset disabled={busy || conflict}>
        {rows.map((item, index) => <div className="points-editor-row" key={item.key}>
          <TextField id={`point-work-${item.key}`} label="Название работы" aria-label={`Название работы ${index + 1}`}
            value={item.name} required maxLength={160} onChange={event => update(item.key, { name: event.target.value })} />
          <SelectField id={`point-kind-${item.key}`} label="Вид работы" aria-label={`Вид работы ${index + 1}`}
            value={item.kind} disabled={locked} onChange={event => update(item.key, { kind: event.target.value as WorkKind })}>
            <option value="assessment">Работа в семестре</option>
            <option value="attendance">Посещение занятий</option>
            <option value="final">{plan.assessment === "credit" ? "Зачёт" : "Экзамен"}</option>
          </SelectField>
          <TextField id={`point-max-${item.key}`} label="Максимум" aria-label={`Максимум работы ${index + 1}`}
            type="number" min="0.01" max="100" step="0.01" required value={item.maximum} disabled={locked}
            onChange={event => update(item.key, { maximum: event.target.value })} />
          {!locked && <Button type="button" variant="outline" aria-label={`Удалить работу ${index + 1}`}
            onClick={() => setRows(items => items.filter(work => work.key !== item.key))}>Удалить</Button>}
        </div>)}
        {!locked && <Button type="button" variant="outline" disabled={rows.length >= 30}
          onClick={() => setRows(items => [...items, createWork("", "")])}>Добавить работу</Button>}
        <p>Работы в семестре · {formatPoints((total - finals) / 100)} баллов<br />
          Итоговая аттестация · {formatPoints(finals / 100)} баллов</p>
        {total !== 10000 && <p className="muted">Сумма максимумов должна равняться 100 баллам.</p>}
        {attendanceCount > 1 && <p className="muted">Добавьте только одну работу за посещение занятий.</p>}
        <label className="points-checkbox">
          <input type="checkbox" checked={requiresAttendance} onChange={event => setRequiresAttendance(event.target.checked)} />
          <span>Требовать явку на {assessment}</span>
        </label>
      </fieldset>
      <Button type="submit" disabled={!valid || busy || conflict}>{busy ? "Сохраняем…" : "Сохранить схему"}</Button>
      {problem && <p role="alert">{problem}</p>}
      {conflict && <Button type="button" variant="outline" onClick={onConflict}>Загрузить текущую схему</Button>}
    </form>
    <details className="academic-scoring-rules">
      <summary>Шкала оценивания</summary>
      <PointScaleTable scale={plan.scale} assessment={plan.assessment} />
    </details>
  </section>;
}

function StudentMarks({ studentId, plan, onScored, onPlanChanged }: {
  studentId: string; plan: PointPlan; onScored: () => void; onPlanChanged: () => void;
}) {
  const getProgress = useCallback((signal: AbortSignal) => loadStaffPointProgress(studentId, plan.courseId, signal), [studentId, plan.courseId]);
  const progress = useRemote(studentId, getProgress);
  const [componentId, setComponentId] = useState("");
  const [notice, setNotice] = useState("");
  function saved(message: string) {
    setNotice(message);
    progress.retry();
  }
  return <div className="point-marks">
    <p className="points-notice" role="status">{notice}</p>
    {progress.error ? <RequestFailure error={progress.error} retry={progress.retry} title="Не удалось загрузить баллы" />
      : progress.data ? Number(progress.data.progress.planVersion) === Number(plan.version)
        ? <MarkFields data={progress.data} plan={plan} studentId={studentId} componentId={componentId} onSelect={setComponentId}
          onScored={() => { onScored(); saved("Баллы сохранены."); }} onAttendance={() => saved("Явка сохранена.")}
          reload={onPlanChanged} />
        : <Button type="button" variant="outline" onClick={onPlanChanged}>Обновить схему оценивания</Button>
      : <Skeleton label="Загружаем баллы студента…" />}
  </div>;
}

function MarkFields({ data, plan, studentId, componentId, onSelect, onScored, onAttendance, reload }: {
  data: StaffPointProgress; plan: PointPlan; studentId: string; componentId: string; onSelect: (id: string) => void;
  onScored: () => void; onAttendance: () => void; reload: () => void;
}) {
  const { progress } = data;
  const manual = progress.components.filter(item => item.kind !== "attendance");
  const work = manual.find(item => item.id === componentId);
  const score = data.scores.find(item => item.componentId === componentId);
  const [problem, setProblem] = useState("");
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState(false);
  async function save(change: () => Promise<void>, done: () => void) {
    setBusy(true);
    setProblem("");
    try { await change(); done(); }
    catch (error) {
      const stale = error instanceof ApiError && error.status === 409;
      setConflict(stale);
      setProblem(stale ? "Данные изменились. Обновите схему и проверьте баллы." : "Не удалось сохранить изменения. Повторите попытку.");
    } finally { setBusy(false); }
  }
  return <>
    <p><strong>Набрано {formatPoints(progress.earned)} из {formatPoints(progress.maximum)}</strong></p>
    <PointStanding points={progress} assessment={plan.assessment} />
    <ul className="point-score-list">{progress.components.map(item => <li key={item.id}>
      <span>{item.name}{item.incomplete && " · предварительно"}</span>
      <strong>{item.points === null ? "—" : formatPoints(item.points)} из {formatPoints(item.maximum)}</strong>
    </li>)}</ul>
    <fieldset className="point-mark-controls" disabled={busy || conflict}>
      {!!manual.length && <SelectField id="point-score-work" label="Работа" value={componentId} onChange={event => onSelect(event.target.value)}>
        <option value="">Выберите работу</option>
        {manual.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </SelectField>}
      {work && <ScoreForm key={work.id} initial={score?.points ?? null} maximum={Number(work.maximum)}
        onSave={points => save(() => savePointScore(studentId, plan.courseId, work.id, {
          points, version: Number(score?.version ?? 0), planVersion: Number(plan.version),
        }), onScored)} />}
      {progress.requiresFinalAttendance && <AttendanceForm initial={progress.finalAttendance} onSave={present => save(
        () => saveFinalAttendance(studentId, plan.courseId, {
          present, version: Number(data.finalAttendanceVersion), planVersion: Number(plan.version),
        }), onAttendance)} />}
    </fieldset>
    {problem && <p role="alert">{problem}</p>}
    {conflict && <Button type="button" variant="outline" onClick={reload}>Обновить данные</Button>}
  </>;
}

function ScoreForm({ initial, maximum, onSave }: {
  initial: string | number | null; maximum: number; onSave: (points: number | null) => Promise<void>;
}) {
  const [points, setPoints] = useState(initial === null ? "" : String(initial));
  return <form className="point-entry-form" onSubmit={event => {
    event.preventDefault();
    void onSave(points === "" ? null : Number(points));
  }}>
    <TextField id="point-score" label={`Баллы за работу · до ${formatPoints(maximum)}`} type="number" min="0" max={maximum}
      step="0.01" value={points} onChange={event => setPoints(event.target.value)} />
    <Button type="submit" disabled={(points === "" ? null : Number(points)) === (initial === null ? null : Number(initial))}>
      Сохранить баллы
    </Button>
  </form>;
}

function AttendanceForm({ initial, onSave }: { initial: boolean | null; onSave: (present: boolean | null) => Promise<void> }) {
  const [value, setValue] = useState(initial === null ? "" : String(initial));
  return <form className="point-entry-form" onSubmit={event => {
    event.preventDefault();
    void onSave(value === "" ? null : value === "true");
  }}>
    <SelectField id="point-final-attendance" label="Явка на итоговую аттестацию" value={value}
      onChange={event => setValue(event.target.value)}>
      <option value="">Без отметки</option>
      <option value="true">Присутствовал</option>
      <option value="false">Не присутствовал</option>
    </SelectField>
    <Button type="submit" disabled={(value === "" ? null : value === "true") === initial}>Сохранить явку</Button>
  </form>;
}
