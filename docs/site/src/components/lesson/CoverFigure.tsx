// The opening idea: an agent stops when the work looks done, and the
// environment's gates carry it on to done. The agent (the accent dot) pauses at
// "Looks done", passes the three gates, and lands on "Is done". The base
// styles are the final state; the page's `motion` class plays the journey.
const gates = [
  { x: 162, label: "Tell" },
  { x: 220, label: "Check" },
  { x: 278, label: "Bound" },
];

export default function CoverFigure({ small = false }: { small?: boolean }) {
  return (
    <svg
      className={`cover-figure${small ? " cover-figure--small" : ""}`}
      viewBox="0 0 360 150"
      role="img"
      aria-label="An agent stops where the work looks done. Tell, check, and bound gates carry it on to where the work is done."
    >
      <path className="draw" d="M20 80 H330" pathLength="1" />
      <circle className="mark" cx="120" cy="80" r="7" />
      <text className="label label--muted" x="120" y="52" textAnchor="middle">
        Looks done
      </text>
      {gates.map((gate, index) => (
        <g key={gate.label} className="gate" style={{ "--gate": index }}>
          <rect x={gate.x - 5} y="64" width="10" height="32" rx="3" />
          <text className="label label--muted" x={gate.x} y="122" textAnchor="middle">
            {gate.label}
          </text>
        </g>
      ))}
      <circle className="mark" cx="318" cy="80" r="12" />
      <text className="label" x="318" y="52" textAnchor="middle">
        Is done
      </text>
      <g className="agent">
        <circle cx="0" cy="80" r="12" />
      </g>
      <path className="tick" d="M312 80 l4 4 l8 -9" pathLength="1" />
    </svg>
  );
}
