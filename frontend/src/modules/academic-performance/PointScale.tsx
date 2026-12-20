import { useCallback } from "react";
import { loadStudentPoints } from "./api";
import { useRemote } from "./remote";
import { gradeBands, gradeForPoints } from "./gradingScale";

export function PointScale({ courseId }: { courseId: string }) {
  const load = useCallback((signal: AbortSignal) => loadStudentPoints(courseId, signal), [courseId]);
  const result = useRemote(courseId, load);
  const points = result.data;
  if (result.error) return <small className="point-scale-empty">Баллы недоступны</small>;
  if (!points) return <small className="point-scale-empty">Загружаем баллы…</small>;
  if (!points.components.length) return <small className="point-scale-empty">Правила оценивания ещё не опубликованы</small>;
  const earned = Number(points.earned);
  const band = gradeForPoints(earned);
  return <div className="point-scale">
    <div className="point-scale-value"><strong>{new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(earned)}</strong><span> / 100 баллов</span><span className="point-scale-letter" title="Текущий уровень по баллам">{band.letter}</span></div>
    <div className="point-scale-bands" role="img" aria-label={`${earned} из 100 баллов. Шкала СПбГУ, текущий уровень ${band.letter}`}>
      {gradeBands.map(({ letter, start, end, range }) => <div key={letter} className="point-scale-band" style={{ flex: end - start }} title={`${letter}: ${range} баллов`}>
        <div className="point-scale-segment"><span style={{ width: `${Math.min(100, Math.max(0, (earned - start) / (end - start) * 100))}%` }} /></div>
        <small>{letter}</small>
      </div>)}
    </div>
  </div>;
}
