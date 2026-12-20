import type { PointPlan, StudentPoints } from "./api";
import type { Discipline } from "./model";

type Assessment = Discipline["assessment"];
const formatNumber = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });
const grades: Record<number, string> = {
  5: "отлично",
  4: "хорошо",
  3: "удовлетворительно",
  2: "неудовлетворительно",
};

export function formatPoints(value: string | number) {
  return formatNumber.format(Number(value));
}

export function assessmentName(assessment: Assessment) {
  return assessment === "credit" ? "зачёт" : "экзамен";
}

export function gradeLabel(band: PointPlan["scale"][number], assessment: Assessment) {
  if (assessment === "credit") return band.creditPassed ? "зачтено" : "не зачтено";
  return grades[Number(band.grade)];
}

export function PointScaleTable({ scale, assessment }: { scale: PointPlan["scale"]; assessment: Assessment }) {
  return (
    <table className="point-scale">
      <caption>Перевод баллов в оценку</caption>
      <thead><tr><th scope="col">Баллы</th><th scope="col">ECTS</th><th scope="col">Оценка</th></tr></thead>
      <tbody>{scale.map((band, index) => {
        const range = index === 0 ? `${band.minimum}–100`
          : index === scale.length - 1 ? `менее ${scale[index - 1].minimum}`
          : `${band.minimum} – менее ${scale[index - 1].minimum}`;
        return <tr key={band.ects}><td>{range}</td><td>{band.ects}</td><td>{gradeLabel(band, assessment)}</td></tr>;
      })}</tbody>
    </table>
  );
}

export function PointStanding({ points, assessment }: { points: StudentPoints; assessment: Assessment }) {
  return (
    <div className="point-standing">
      {points.standing && (
        <p>По набранным баллам <strong>{points.standing.ects} · {gradeLabel(points.standing, assessment)}</strong></p>
      )}
      {points.requiresFinalAttendance && (
        <p>{points.finalAttendance === true ? "Явка на итоговую аттестацию подтверждена."
          : points.finalAttendance === false ? "Отмечена неявка на итоговую аттестацию."
          : "Явка на итоговую аттестацию обязательна. Отметки пока нет."}</p>
      )}
    </div>
  );
}
