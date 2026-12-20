import { useCallback } from "react";
import { loadStudentPoints } from "./api";
import { useRemote } from "./remote";

const bands = [
  { letter: "F", start: 0, end: 60 },
  { letter: "E", start: 60, end: 65 },
  { letter: "D", start: 65, end: 75 },
  { letter: "C", start: 75, end: 85 },
  { letter: "B", start: 85, end: 95 },
  { letter: "A", start: 95, end: 100 },
];

export function PointScale({ courseId }: { courseId: string }) {
  const load = useCallback((signal: AbortSignal) => loadStudentPoints(courseId, signal), [courseId]);
  const result = useRemote(courseId, load);
  const points = result.data;
  if (result.error) return <small className="point-scale-empty">Баллы недоступны</small>;
  if (!points) return <small className="point-scale-empty">Загружаем баллы…</small>;
  if (!points.components.length) return <small className="point-scale-empty">Правила оценивания ещё не опубликованы</small>;
  const earned = Number(points.earned);
  return <div className="point-scale">
    <div className="point-scale-value"><strong>{new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(earned)}</strong><span> / 100 баллов</span></div>
    <div className="point-scale-bands" role="img" aria-label={`${earned} из 100 баллов. Ориентировочная шкала F–A`}>
      {bands.map(({ letter, start, end }) => <div key={letter} className="point-scale-band" style={{ flex: end - start }} title={`${letter}: ${start}–${end === 100 ? 100 : end - 1} баллов`}>
        <div className="point-scale-segment"><span style={{ width: `${Math.min(100, Math.max(0, (earned - start) / (end - start) * 100))}%` }} /></div>
        <small>{letter}</small>
      </div>)}
    </div>
  </div>;
}
