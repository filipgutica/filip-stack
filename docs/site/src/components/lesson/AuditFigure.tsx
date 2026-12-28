// Run an audit: the eight pillar checks flow into three results, the scores,
// a statement of how much the agent can do alone, and an ordered fix list.
// The score bars show the worked example's result, every pillar at 1 of 3,
// and say so. The statement is drawn as lines of text, not a position on a
// scale. The base styles are the final state; motion runs the checks, then
// fills each result.
const checks = Array.from({ length: 8 }, (_, index) => index);
const statement = [104, 88, 60];
const fixes = [0, 1, 2];

export default function AuditFigure() {
  return (
    <svg
      className="audit-figure"
      viewBox="0 0 400 228"
      role="img"
      aria-label="An audit turns the eight pillar checks into scores, a statement of how much the agent can do alone, and an ordered fix list. The scores shown are the worked example's: every pillar at 1 of 3."
    >
      <text className="label label--muted" x="0" y="18">
        Eight pillar checks
      </text>
      {checks.map((check) => (
        <rect
          key={check}
          className="check"
          style={{ "--i": check }}
          x={check * 30}
          y="26"
          width="22"
          height="22"
          rx="5"
        />
      ))}
      <path className="flow" d="M118 60 V84" />
      <path className="flow-head" d="M112 78 l6 7 l6 -7" />

      <g className="result" style={{ "--r": 0 }}>
        <text className="label" x="0" y="112">
          Scores
        </text>
        {checks.map((check) => (
          <rect key={`s${check}`} className="bar-track" x={check * 14} y="124" width="9" height="60" rx="2" />
        ))}
        {checks.map((check) => (
          <rect key={`b${check}`} className="bar" x={check * 14} y="164" width="9" height="20" rx="2" />
        ))}
        <text className="label label--muted" x="0">
          <tspan x="0" y="204">
            Worked example:
          </tspan>
          <tspan x="0" y="224">
            1 of 3 each
          </tspan>
        </text>
      </g>
      <g className="result" style={{ "--r": 1 }}>
        <text className="label" x="140" y="112">
          Agent alone
        </text>
        {statement.map((width, line) => (
          <rect key={line} className="line" x="140" y={128 + line * 18} width={width} height="8" rx="4" />
        ))}
      </g>
      <g className="result" style={{ "--r": 2 }}>
        <text className="label" x="280" y="112">
          Ordered fixes
        </text>
        {fixes.map((fix) => (
          <g key={fix}>
            <text className="fix-number" x="280" y={140 + fix * 22}>
              {fix + 1}
            </text>
            <rect className="fix" x="298" y={130 + fix * 22} width={94 - fix * 18} height="12" rx="6" />
          </g>
        ))}
      </g>
    </svg>
  );
}
