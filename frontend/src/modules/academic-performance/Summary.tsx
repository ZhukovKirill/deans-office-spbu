import { useCallback } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { loadPerformance, loadSemesters } from "./api";
import { RequestFailure, useRemote } from "./remote";
import { Skeleton } from "../../components/ui/primitives";
import { EmptyState } from "../../shared/states";
import { formatDate } from "./model";
import { SemesterField } from "./SemesterField";
import { PointScale } from "./PointScale";
import "./performance.css";

export function AcademicSummary() {
  const [params, setParams] = useSearchParams();
  const catalog = useRemote("semesters", loadSemesters);
  const semesterId =
    params.get("semester") ?? catalog.data?.defaultSemesterId ?? "";
  const semester = catalog.data?.semesters.find((s) => s.id === semesterId);
  const load = useCallback(
    (signal: AbortSignal) => loadPerformance(semesterId, signal),
    [semesterId],
  );
  const result = useRemote(semester ? semesterId : "", load);
  const summary = result.data?.summary;
  return (
    <section
      className="performance-home"
      aria-labelledby="performance-summary-title"
    >
      <h2 id="performance-summary-title">Успеваемость</h2>
      {catalog.error ? (
        <RequestFailure error={catalog.error} retry={catalog.retry} />
      ) : !catalog.data ? (
        <Skeleton label="Загружаем семестры…" />
      ) : !catalog.data.semesters.length ? (
        <EmptyState
          title="Семестров пока нет"
          text="Учебные данные ещё не добавлены."
        />
      ) : (
        <>
          <SemesterField
            id="summary-semester"
            semesters={catalog.data.semesters}
            value={semesterId}
            onChange={(nextId) => {
              const next = new URLSearchParams(params);
              next.set("semester", nextId);
              setParams(next);
            }}
          />
          {!semester ? (
            <p>Выберите доступный семестр.</p>
          ) : result.error ? (
            <RequestFailure error={result.error} retry={result.retry} />
          ) : !summary ? (
            <Skeleton label="Загружаем успеваемость…" />
          ) : (
            <>
              {summary.total === 0 ? (
                <p>Дисциплин пока нет.</p>
              ) : (
                <div className="performance-home-courses">
                  {result.data?.disciplines.slice(0, 2).map(d => (
                    <Link className="performance-home-course" key={d.id} to={"/student/academic-performance?" + new URLSearchParams({ semester: semesterId, discipline: d.id })}>
                      <strong>{d.name}</strong>
                      <PointScale courseId={d.id} />
                    </Link>
                  ))}
                  <p className="muted performance-scale-caption">Шкала F–A ориентировочная</p>
                  <dl className="performance-summary-values performance-home-stats">
                    <div><dt>Сдано дисциплин</dt><dd>{summary.passed} из {summary.total}</dd></div>
                    <div><dt>Зачёты</dt><dd>{summary.credits}</dd></div>
                    <div><dt>Средний балл</dt><dd>{summary.average === null ? "Оценок пока нет" : new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(summary.average)}</dd></div>
                    <div><dt>Задолженности</dt><dd>{summary.debts}</dd></div>
                  </dl>
                </div>
              )}
              <div className="academic-next-exam">
                <h3>Ближайший экзамен</h3>
                {summary.nextExam ? (
                  <Link
                    to={
                      "/student/academic-performance?" +
                      new URLSearchParams({
                        semester: semesterId,
                        discipline: summary.nextExam.courseId,
                      })
                    }
                    aria-label={
                      "Открыть ближайший экзамен: " + summary.nextExam.name
                    }
                  >
                    <strong>{summary.nextExam.name}</strong>
                    <time dateTime={summary.nextExam.date}>
                      {formatDate(summary.nextExam.date)}
                    </time>
                  </Link>
                ) : (
                  <p className="muted">Предстоящих экзаменов пока нет.</p>
                )}
              </div>
              <Link
                className="academic-all-link"
                to={
                  "/student/academic-performance?semester=" +
                  encodeURIComponent(semesterId)
                }
              >
                Смотреть все предметы
              </Link>
            </>
          )}
        </>
      )}
    </section>
  );
}
