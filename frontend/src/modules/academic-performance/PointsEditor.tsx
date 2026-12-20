import { useCallback, useState } from "react";
import { Button } from "../../components/ui/button";
import { Skeleton } from "../../components/ui/primitives";
import { ApiError } from "../../shared/api";
import { loadPointPlan, loadStaffPointScores, savePointPlan, savePointScore, type PointPlan } from "./api";
import { RequestFailure, useRemote } from "./remote";
import { GradingScaleRules } from "./gradingScale";

const defaultComponents: PointPlan["components"] = [
  { id: "", name: "Контрольная работа 1", kind: "assessment", maximum: 20, isAttendance: false },
  { id: "", name: "Контрольная работа 2", kind: "assessment", maximum: 20, isAttendance: false },
  { id: "", name: "Посещение занятий", kind: "attendance", maximum: 10, isAttendance: true },
  { id: "", name: "Работа на уроке", kind: "activity", maximum: 10, isAttendance: false },
  { id: "", name: "Итоговая аттестация", kind: "final", maximum: 40, isAttendance: false },
];

export function PointsEditor({ studentId, courseId, onSaved }: { studentId?: string; courseId: string; onSaved?: () => void }) {
  const loadPlan = useCallback((signal: AbortSignal) => loadPointPlan(courseId, signal), [courseId]);
  const plan = useRemote(courseId, loadPlan);
  const loadScores = useCallback((signal: AbortSignal) => loadStaffPointScores(studentId!, courseId, signal), [studentId, courseId]);
  const scores = useRemote(studentId ? studentId + "/" + courseId : "", loadScores);
  const [draft, setDraft] = useState<PointPlan>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  if (plan.error) return <RequestFailure error={plan.error} retry={plan.retry} title="Не удалось загрузить балльный план" />;
  if (studentId && scores.error) return <RequestFailure error={scores.error} retry={scores.retry} title="Не удалось загрузить баллы" />;
  if (!plan.data || (studentId && scores.data === undefined)) return <Skeleton label="Загружаем баллы…" />;
  const value = draft ?? plan.data;
  const components = draft || value.components.length ? value.components : defaultComponents;
  const total = components.reduce((sum, x) => sum + Math.round(Number(x.maximum) * 100), 0) / 100;
  const semesterPoints = components.filter(x => x.kind !== "final").reduce((sum, x) => sum + Math.round(Number(x.maximum) * 100), 0) / 100;
  const validPlan = components.length > 0 && components.every(x => x.name.trim() && Number(x.maximum) > 0) && components.filter(x => x.isAttendance).length <= 1 && components.filter(x => x.kind === "activity").length <= 1 && total === 100;

  function update(index: number, patch: Partial<PointPlan["components"][number]>) {
    setDraft({ ...value, components: components.map((x, n) => n === index ? { ...x, ...patch } : x) });
  }

  async function submitPlan() {
    setBusy(true); setMessage("");
    try {
      await savePointPlan(courseId, { version: Number(value.version), components: components.map(x => ({ id: x.id || null, name: x.name, kind: x.kind, maximum: Number(x.maximum), isAttendance: x.isAttendance, date: x.kind === "assessment" ? x.date ?? null : null })) });
      setDraft(undefined); plan.retry(); if (studentId) scores.retry(); onSaved?.(); setMessage("Балльный план сохранён.");
    } catch (error) {
      setMessage(error instanceof ApiError && error.status === 409 ? "План изменился либо новые максимумы или виды работ конфликтуют с уже выставленными баллами. Проверьте результаты студентов." : "Не удалось сохранить балльный план.");
    } finally { setBusy(false); }
  }

  return <section className="academic-panel points-editor" aria-label="Правила оценивания">
    <h3>Правила оценивания · 100 баллов</h3>
    <p className="muted">Распределите баллы между работами в семестре и итоговой аттестацией. Правила действуют для выбранной дисциплины и группы.</p>
    <div className="plan-split"><span>Работа в семестре <strong>{semesterPoints} баллов</strong></span><span>Итоговая аттестация <strong>{total - semesterPoints} баллов</strong></span></div>
    {components.map((component, i) => {
      const score = scores.data?.find(x => x.componentId === component.id);
      const automatic = component.isAttendance || component.kind === "activity";
      return <div className="points-editor-row" key={component.id || i}>
        <label>Название компонента<input aria-label={"Название компонента " + (i + 1)} value={component.name} disabled={busy} onChange={e => update(i, { name: e.target.value })} /></label>
        <label>Вид компонента<select aria-label={"Вид компонента " + (i + 1)} value={component.kind} disabled={busy} onChange={e => update(i, { kind: e.target.value, isAttendance: e.target.value === "attendance" })}><option value="assessment">Контрольная или другая работа</option><option value="attendance">Посещение занятий</option><option value="activity">Работа на уроке (+)</option><option value="final">Итоговая аттестация</option></select></label>
        <label>Максимум баллов<input aria-label={"Максимум: " + component.name} type="number" min="0.01" max="100" step="0.01" value={component.maximum} disabled={busy} onChange={e => update(i, { maximum: Number(e.target.value) })} /></label>
        {component.kind === "assessment" && <label>Дата работы<input aria-label={"Дата: " + component.name} type="date" value={component.date ?? ""} disabled={busy} onChange={e => update(i, { date: e.target.value || null })} /></label>}
        <button type="button" className="text-button" aria-label={"Удалить компонент " + component.name} disabled={busy} onClick={() => setDraft({ ...value, components: components.filter((_, n) => n !== i) })}>Удалить</button>
        {automatic ? <span className="muted">Рассчитывается из журнала занятий автоматически</span> : studentId && <label>Баллы студента<input key={component.id + "/" + (score?.version ?? 0)} aria-label={"Баллы: " + component.name} type="number" min="0" max={component.maximum} step="0.01" placeholder="Не выставлено" defaultValue={score?.points ?? ""} disabled={!component.id || busy || !!draft} onBlur={async e => {
          const points = e.target.value === "" ? null : Number(e.target.value);
          if (points === (score?.points == null ? null : Number(score.points))) return;
          if (points !== null && (!Number.isFinite(points) || points < 0 || points > Number(component.maximum))) { setMessage("Баллы должны быть в пределах максимума работы."); return; }
          try { await savePointScore(studentId, courseId, component.id, { points, version: Number(score?.version ?? 0), planVersion: Number(plan.data?.version) }); scores.retry(); onSaved?.(); setMessage("Баллы сохранены."); }
          catch { setMessage("Не удалось сохранить баллы. Проверьте значение и обновите данные."); }
        }} /></label>}
      </div>;
    })}
    <div className="journal-file-actions"><Button type="button" variant="outline" disabled={busy} onClick={() => setDraft({ ...value, components: [...components, { id: "", name: "Новая работа", kind: "assessment", maximum: 0, isAttendance: false }] })}>Добавить компонент</Button>
    <Button type="button" disabled={busy || !validPlan} onClick={() => void submitPlan()}>{busy ? "Сохраняем…" : "Сохранить план баллов"}</Button></div>
    <p className="muted">Всего: <strong>{total} из 100</strong>. Если уже выставлены баллы, новый максимум должен покрывать их. Вес посещения и каждого плюса рассчитывается от общего числа занятий.</p>
    {message && <p role="status">{message}</p>}
    <details className="academic-scoring-rules"><summary>Шкала СПбГУ и ECTS</summary><GradingScaleRules /><p>Даже при достаточных баллах за семестр требуется явка на экзамен или зачёт. Итог подтверждает преподаватель.</p></details>
  </section>;
}
