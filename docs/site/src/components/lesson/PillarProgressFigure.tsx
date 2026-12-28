// Where this pillar stands among the eight: earlier pillars stand built, this
// one rises in the accent with its job above it, and later ones wait as
// outlines. The base styles are the final state; motion raises the column.
interface PillarProgressFigureProps {
  number: number;
  job: "Tell" | "Check" | "Bound";
}

const columns = Array.from({ length: 8 }, (_, index) => index + 1);
const x = (column: number) => 24 + (column - 1) * 40;

export default function PillarProgressFigure({ number, job }: PillarProgressFigureProps) {
  return (
    <svg
      className="pillar-progress"
      viewBox="0 0 344 132"
      role="img"
      aria-label={`Pillar ${number} of 8, a ${job} pillar.`}
    >
      <text className="job" x={x(number) + 8} y="18" textAnchor="middle">
        {job}
      </text>
      {columns.map((column) => (
        <rect
          key={column}
          className={`column${column < number ? " column--built" : ""}${column === number ? " column--current" : ""}`}
          x={x(column)}
          y="30"
          width="16"
          height="72"
          rx="3"
        />
      ))}
      <path className="plinth" d="M12 104 H332" />
      {columns.map((column) => (
        <text
          key={`n${column}`}
          className={`number${column === number ? " number--current" : ""}`}
          x={x(column) + 8}
          y="124"
          textAnchor="middle"
        >
          {column}
        </text>
      ))}
    </svg>
  );
}
