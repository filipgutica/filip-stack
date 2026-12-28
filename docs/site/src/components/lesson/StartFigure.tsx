// Where to start: one path forks. An existing repository leads to an audit; a
// new project leads to the gates, added before the code. An agent takes each
// branch. The base styles are the final state.
const branches = [
  { y: 52, from: ["Existing", "repository"], to: ["Audit it"] },
  { y: 140, from: ["New project"], to: ["Gates", "before code"] },
].map((branch) => ({ ...branch, d: `M31 96 C 80 96, 80 ${branch.y}, 130 ${branch.y} H279` }));

export default function StartFigure() {
  return (
    <svg
      className="start-figure"
      viewBox="0 0 424 180"
      role="img"
      aria-label="Two ways to start: audit an existing repository, or add the gates before you write code on a new project."
    >
      <circle className="node" cx="24" cy="96" r="7" />
      {branches.map((branch, index) => (
        <g key={branch.y} style={{ "--branch": index }}>
          <path className="draw" d={branch.d} pathLength="1" />
          <text className="label label--muted">
            {branch.from.map((line, row) => (
              <tspan key={line} x="138" y={branch.y - 12 - (branch.from.length - 1 - row) * 20}>
                {line}
              </tspan>
            ))}
          </text>
          <circle className="end" cx="290" cy={branch.y} r="11" />
          <path className="tick" d={`M284 ${branch.y} l4 4 l8 -9`} pathLength="1" />
          <text className="label">
            {branch.to.map((line, row) => (
              <tspan key={line} x="310" y={branch.y + 5 - ((branch.to.length - 1) * 20) / 2 + row * 20}>
                {line}
              </tspan>
            ))}
          </text>
          <circle className="agent" r="6" style={{ offsetPath: `path('${branch.d}')` }} />
        </g>
      ))}
    </svg>
  );
}
