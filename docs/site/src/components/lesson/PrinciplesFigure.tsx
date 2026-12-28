import { principles } from "./pillars";

// Six principles build one picture: each chip slides in, a curve draws to the
// ring, and the ring gains that principle's segment. The final state is the
// whole ring. Segments use pathLength 1, so each one is a sixth less a gap.
const gap = 0.012;
const share = 1 / principles.length;
const chips = principles.map(({ name }, index) => ({ name, y: 10 + index * 40 }));

export default function PrinciplesFigure() {
  return (
    <svg
      className="principles-figure"
      viewBox="0 0 460 250"
      role="img"
      aria-label="Six principles, from discoverability to simplicity, each add one segment to a single ring: an agent-ready environment."
    >
      {chips.map((chip, index) => (
        <g key={chip.name} className="chip" style={{ "--n": index }}>
          <rect x="2" y={chip.y} width="250" height="30" rx="15" />
          <text x="14" y={chip.y + 20}>
            {chip.name}
          </text>
          <path
            className="wire"
            d={`M252 ${chip.y + 15} C 284 ${chip.y + 15}, 284 125, 318 125`}
            pathLength="1"
          />
        </g>
      ))}
      <circle className="track" cx="388" cy="125" r="64" />
      {chips.map((chip, index) => (
        <circle
          key={`segment-${chip.name}`}
          className="segment"
          cx="388"
          cy="125"
          r="64"
          pathLength="1"
          strokeDasharray={`${share - gap} 1`}
          strokeDashoffset={-index * share}
          style={{ "--n": index }}
        />
      ))}
      <text className="centre" x="388" y="118" textAnchor="middle">
        Agent-ready
      </text>
      <text className="centre centre--muted" x="388" y="142" textAnchor="middle">
        environment
      </text>
    </svg>
  );
}
