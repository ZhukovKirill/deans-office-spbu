export const gradeBands = [
  { letter: "F", start: 0, end: 50, range: "менее 50", exam: "неудовлетворительно", credit: "не зачтено" },
  { letter: "E", start: 50, end: 61, range: "50–60", exam: "удовлетворительно", credit: "зачтено" },
  { letter: "D", start: 61, end: 70, range: "61–69", exam: "удовлетворительно", credit: "зачтено" },
  { letter: "C", start: 70, end: 80, range: "70–79", exam: "хорошо", credit: "зачтено" },
  { letter: "B", start: 80, end: 90, range: "80–89", exam: "хорошо", credit: "зачтено" },
  { letter: "A", start: 90, end: 100, range: "90–100", exam: "отлично", credit: "зачтено" },
];

export function gradeForPoints(points: number) {
  return gradeBands.find(band => points < band.end) ?? gradeBands[gradeBands.length - 1];
}

export function GradingScaleRules() {
  return <div className="grading-scale-scroll"><table className="grading-scale-table">
    <thead><tr><th>Баллы</th><th>ECTS</th><th>Экзамен</th><th>Зачёт</th></tr></thead>
    <tbody>{[...gradeBands].reverse().map(band => <tr key={band.letter}><td>{band.range}</td><td><strong>{band.letter}</strong></td><td>{band.exam}</td><td>{band.credit}</td></tr>)}</tbody>
  </table></div>;
}
