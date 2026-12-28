// The scoring rule for a pillar that covers several artifacts: the pillar
// takes the level of its weakest one. The bar heights only rank the
// artifacts; they are not scores. Bars rise, then a line drops to the lowest
// and marks it as the pillar's score. The base styles are the final state.
const artifacts = [
  { label: "File", height: 108, weakest: false },
  { label: "Skill", height: 72, weakest: false },
  { label: "Review angle", height: 36, weakest: true },
];
const base = 150;
const lowest = base - Math.min(...artifacts.map((artifact) => artifact.height));

export default function WeakestFigure() {
  return (
    <svg
      className="weakest-figure"
      viewBox="0 0 400 180"
      role="img"
      aria-label="A pillar that covers several files, skills, or review angles scores as its weakest one."
    >
      <path className="base" d={`M0 ${base} H260`} />
      {artifacts.map((artifact, index) => (
        <g key={artifact.label} style={{ "--i": index }}>
          <rect
            className={`bar${artifact.weakest ? " bar--weakest" : ""}`}
            x={10 + index * 84}
            y={base - artifact.height}
            width="44"
            height={artifact.height}
            rx="4"
          />
          <text className="axis" x={32 + index * 84} y="172" textAnchor="middle">
            {artifact.label}
          </text>
        </g>
      ))}
      <path className="floor" d={`M0 ${lowest} H256`} />
      <text className="label" x="264" y={lowest - 6}>
        Pillar score
      </text>
      <text className="label label--muted" x="264" y={lowest + 16}>
        the weakest one
      </text>
    </svg>
  );
}
