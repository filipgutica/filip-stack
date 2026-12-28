// Review the proof, not the code. The reviewer's focus (the accent frame)
// starts on the diff, moves to the proof, and checks it off row by row while
// the diff fades back. The base styles are that final state.
const diffLines = [92, 118, 64, 104, 120, 80, 110, 56, 98, 74];
const rows = [
  { label: "End result", y: 56 },
  { label: "Reproducible run", y: 108 },
  { label: "Key metrics", y: 160 },
];

export default function ProofFigure() {
  return (
    <svg
      className="proof-figure"
      viewBox="0 0 432 214"
      role="img"
      aria-label="A person's review moves from the diff to the proof: the end result, a reproducible run, and key metrics, each checked."
    >
      <g className="diff">
        <text className="title" x="8" y="18">
          The diff
        </text>
        <rect className="panel" x="8" y="30" width="200" height="176" rx="8" />
        {diffLines.map((width, index) => (
          <rect key={index} className="code" x="22" y={46 + index * 15} width={width} height="5" rx="2.5" />
        ))}
      </g>
      <g className="proof">
        <text className="title" x="224" y="18">
          The proof
        </text>
        <rect className="panel" x="224" y="30" width="200" height="176" rx="8" />
        {rows.map((row, index) => (
          <g key={row.label} style={{ "--n": index }}>
            <text className="row" x="236" y={row.y}>
              {row.label}
            </text>
            <circle className="check" cx="408" cy={row.y - 5} r="9" />
            <path className="tick" d={`M403.5 ${row.y - 5} l3 3 l5.5 -6`} />
          </g>
        ))}
        {/* End result: a frame with the change in it. */}
        <rect className="art" x="236" y="64" width="44" height="22" rx="3" />
        <rect className="art art--accent" x="242" y="72" width="22" height="6" rx="2" />
        {/* Reproducible run: fails before the change, passes after it. */}
        <text className="run" x="236" y="132">
          fail
        </text>
        <text className="run" x="274" y="132">
          →
        </text>
        <text className="run run--pass" x="294" y="132">
          pass
        </text>
        {/* Key metrics: three bars under a dashed budget line. */}
        <path className="budget" d="M236 168 H312" />
        <rect className="art art--accent" x="240" y="176" width="12" height="18" rx="2" />
        <rect className="art art--accent" x="260" y="172" width="12" height="22" rx="2" />
        <rect className="art art--accent" x="280" y="180" width="12" height="14" rx="2" />
      </g>
      <rect className="focus" x="218" y="24" width="212" height="188" rx="11" />
    </svg>
  );
}
