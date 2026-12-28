// The two ways guidance goes stale. Drift: the vendor source changes, so the
// guidance's cited claim stops matching it. Decay: an instruction adds value
// while a model needs it; once a model follows it by default, it adds none or
// hurts, drawn as a dashed bar at or below zero. The base styles are the
// final, stale state; motion plays the change.
const zero = 160;

export default function StaleFigure() {
  return (
    <svg
      className="stale-figure"
      viewBox="0 0 400 226"
      role="img"
      aria-label="Drift: a vendor source changes, so a cited claim no longer matches. Decay: once a newer model follows an instruction by default, the instruction adds no value or hurts results."
    >
      <text className="label" x="0" y="18">
        Drift
      </text>
      <rect className="card" x="0" y="26" width="132" height="44" rx="6" />
      <text className="card-text" x="66" y="53" textAnchor="middle">
        Guidance
      </text>
      <path className="link" d="M138 48 H256" />
      <path className="break" d="M191 38 l12 20 M203 38 l-12 20" />
      <g className="source">
        <rect className="card card--changed" x="262" y="26" width="132" height="44" rx="6" />
        <text className="card-text" x="328" y="53" textAnchor="middle">
          Vendor source
        </text>
      </g>

      <text className="label" x="0" y="108">
        Decay
      </text>
      <text className="label label--muted" x="396" y="108" textAnchor="end">
        Value of an instruction
      </text>
      <rect className="value" x="44" y={zero - 36} width="52" height="36" rx="4" />
      <rect className="value value--none" x="234" y={zero} width="52" height="16" rx="4" />
      <text className="label label--muted" x="260" y={zero - 10} textAnchor="middle">
        None, or hurts
      </text>
      <path className="axis" d={`M0 ${zero} H400`} />
      <text className="axis-text" x="70" y="200" textAnchor="middle">
        Model needs it
      </text>
      <text className="axis-text" x="260" textAnchor="middle">
        <tspan x="260" y="200">
          Model follows it
        </tspan>
        <tspan x="260" y="220">
          by default
        </tspan>
      </text>
    </svg>
  );
}
