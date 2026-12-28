// Six parties around one change, each with the part it does. The list under
// the figure says how; the figure shows that the work is shared. Motion
// brings in the change, then each party with its spoke; the base styles are
// the final state. HTML rather than SVG, so names wrap at any text size.
const sides = [
  [
    { who: "You and your team", part: "build it" },
    { who: "The coding agent", part: "works in it" },
    { who: "Tools and CI", part: "enforce it" },
  ],
  [
    { who: "A reviewer agent", part: "reviews the diff" },
    { who: "A person", part: "checks the proof, signs off" },
    { who: "This skill", part: "audits it" },
  ],
];

export default function CastFigure() {
  return (
    <div className="cast-hub-frame">
      <div
        className="cast-hub"
        role="img"
        aria-label="Six parties around one change: you and your team build the environment, the coding agent works in it, tools and CI enforce it, a reviewer agent reviews the diff, a person checks the proof and signs off, and this skill audits it."
      >
        {sides.map((side, sideIndex) => (
          <ul key={sideIndex} className={`cast-hub__side cast-hub__side--${sideIndex ? "end" : "start"}`}>
            {side.map((member, index) => (
              <li key={member.who} style={{ "--n": sideIndex * 3 + index }}>
                <strong>{member.who}</strong>
                <span>{member.part}</span>
              </li>
            ))}
          </ul>
        ))}
        <div className="cast-hub__core">One change</div>
      </div>
    </div>
  );
}
