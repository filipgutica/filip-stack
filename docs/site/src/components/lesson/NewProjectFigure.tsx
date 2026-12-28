// New project: the first three gates go in before the code. Each later gate
// then lowers what a person reviews: a falling step line that carries on past
// the last drawn gate, with no count or end point. Motion adds the gates one
// by one and draws the line; the base styles are the final state.
const first = [
  { lines: ["Starts", "the app"] },
  { lines: ["Runs every", "check"] },
  { lines: ["Stays in", "bounds"] },
].map((gate, index) => ({ ...gate, x: index * 136 }));
const later = [0, 1, 2].map((gate) => 120 + gate * 30);
const step = 10;
const review = `M0 146 ${later.map((x, index) => `H${x + 8} V${146 + (index + 1) * step}`).join(" ")} H212`;
const beyond = `M212 ${146 + later.length * step} H236 V${146 + (later.length + 1) * step} H260`;

export default function NewProjectFigure() {
  return (
    <svg
      className="new-project-figure"
      viewBox="0 0 400 200"
      role="img"
      aria-label="First, gates that let the agent start the app, run every check, and stay out of what it must never touch. Each later gate lowers what a person reviews."
    >
      {first.map((gate, index) => (
        <g key={gate.x} className="first" style={{ "--gate": index }}>
          <rect x={gate.x} y="4" width="128" height="50" rx="6" />
          <text>
            {gate.lines.map((line, row) => (
              <tspan key={line} x={gate.x + 64} y={25 + row * 18} textAnchor="middle">
                {line}
              </tspan>
            ))}
          </text>
        </g>
      ))}
      <text className="label label--muted" x="0" y="92">
        Later gates
      </text>
      {later.map((x, gate) => (
        <rect
          key={x}
          className="later"
          style={{ "--gate": gate }}
          x={x}
          y="79"
          width="16"
          height="16"
          rx="3"
        />
      ))}
      {[0, 1, 2].map((dot) => (
        <circle key={`d${dot}`} className="more" cx={214 + dot * 9} cy="87" r="2" />
      ))}
      <text className="label" x="0" y="130">
        What a person reviews
      </text>
      <path className="review" d={review} pathLength="1" />
      <path className="review review--beyond" d={beyond} />
    </svg>
  );
}
