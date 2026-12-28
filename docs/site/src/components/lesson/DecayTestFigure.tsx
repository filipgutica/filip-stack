// The decay test: take one section out of the guidance, run matched tasks with
// and without it, and delete it only when the results show no difference. The
// section lifts out, the two runs fill to the same length, and the section is
// marked for deletion. The base styles are the final state.
const sections = [0, 1, 2, 3];
const tested = 2;

export default function DecayTestFigure() {
  return (
    <svg
      className="decay-test-figure"
      viewBox="0 0 400 170"
      role="img"
      aria-label="The decay test: remove one section, compare matched runs with and without it, and delete it only when they show no difference."
    >
      <rect className="doc" x="0" y="0" width="128" height="150" rx="8" />
      {sections.map((section) => (
        <rect
          key={section}
          className={`section${section === tested ? " section--tested" : ""}`}
          x="14"
          y={16 + section * 32}
          width="100"
          height="20"
          rx="4"
        />
      ))}
      <text className="label" x="170" y="40">
        With it
      </text>
      <rect className="track" x="270" y="28" width="130" height="16" rx="8" />
      <rect className="run" x="270" y="28" width="102" height="16" rx="8" />
      <text className="label" x="170" y="82">
        Without it
      </text>
      <rect className="track" x="270" y="70" width="130" height="16" rx="8" />
      <rect className="run" x="270" y="70" width="102" height="16" rx="8" />
      <text className="label label--accent" x="170" y="124">
        No difference: delete it
      </text>
    </svg>
  );
}
