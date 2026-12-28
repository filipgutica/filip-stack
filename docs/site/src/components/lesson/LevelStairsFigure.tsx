// Try it: the evidence for static gates climbs the score. Reading the script
// supports level 1 at most. Meeting all of pillar 2's audit check reaches
// level 2, and a check that also blocks merge and is tracked over time
// reaches level 3. The agent dot climbs the stairs; the base styles are the
// final state.
const steps = [
  { level: 1, lines: ["Read the", "script"] },
  { level: 2, lines: ["Audit check", "met in full"] },
  { level: 3, lines: ["Blocks merge,", "tracked"] },
];
const x = (index: number) => index * 135;
const y = (level: number) => 210 - level * 44;

export default function LevelStairsFigure() {
  return (
    <svg
      className="stairs-figure"
      viewBox="0 0 400 214"
      role="img"
      aria-label="Reading the script supports level 1 at most. Level 2 needs all of pillar 2's audit check: one command runs every static gate, CI runs the same command, clean main is green, and suppressions are counted. Level 3 also needs that check to block merge and to be tracked over time."
    >
      {steps.map((step, index) => (
        <g key={step.level} className="step" style={{ "--i": index }}>
          <rect
            className="tread"
            x={x(index)}
            y={y(step.level)}
            width="130"
            height={210 - y(step.level)}
            rx="4"
          />
          <text className="level" x={x(index) + 12} y={y(step.level) + 28}>
            {step.level}
          </text>
          <text className="label" x={x(index) + 2}>
            {step.lines.map((line, row) => (
              <tspan key={line} x={x(index) + 2} y={y(step.level) - 34 + row * 20}>
                {line}
              </tspan>
            ))}
          </text>
        </g>
      ))}
      <circle className="agent-dot" cx={x(2) + 108} cy={y(3) + 22} r="8" />
    </svg>
  );
}
