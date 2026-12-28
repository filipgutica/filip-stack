import { Fragment } from "react";
import { lessonPillars, principles } from "./pillars";

// How principles, pillars, and jobs fit together, drawn from the skill's own
// tables. Columns are the three jobs, and each column's head lists the pillars
// that do that job, so the head is the key. Rows are the principles; a row
// shows, under each job, the tiles of the pillars that principle relies on, so
// a principle with tiles in several columns spans jobs. The grid is drawn for
// the eye; a list under it says the same for screen readers. Motion lays the
// job columns, then fills each principle's row; the base styles are the final
// state.
const jobs = (["Tell", "Check", "Bound"] as const).map((job, index) => ({
  job,
  pillars: lessonPillars.filter((pillar) => pillar.job === job),
  style: { "--i": index },
}));
const rows = principles.map((principle, index) => {
  const uses = principle.pillars as readonly number[];
  const cells = jobs.map(({ job, pillars }) => ({
    job,
    numbers: pillars.map(({ number }) => number).filter((number) => uses.includes(number)),
  }));
  return {
    name: principle.name,
    style: { "--i": index },
    cells,
    // Said in full for screen readers, which skip the drawn grid.
    sentence: `${principle.name} relies on ${uses
      .map((number) => {
        const { title, job } = lessonPillars[number - 1]!;
        return `pillar ${number}, ${title} (${job})`;
      })
      .join(", ")}.`,
  };
});

export default function FitFigure() {
  return (
    <div className="fit">
      <div className="fit__grid" aria-hidden="true">
        <span className="fit__corner">Principle</span>
        {jobs.map((group) => (
          <div key={group.job} className="fit__head" style={group.style}>
            <span className="fit__job">{group.job}</span>
            {group.pillars.map((pillar) => (
              <span key={pillar.number} className="fit__key">
                <span className="fit__tile">{pillar.number}</span>
                <span>{pillar.title}</span>
              </span>
            ))}
          </div>
        ))}
        {rows.map((row) => (
          <Fragment key={row.name}>
            <span className="fit__name" style={row.style}>
              <span className="fit__principle">{row.name}</span>
            </span>
            {row.cells.map((cell) => (
              <span key={cell.job} className="fit__cell" style={row.style}>
                <span className="fit__cell-job">{cell.numbers.length ? cell.job : ""}</span>
                {cell.numbers.map((number) => (
                  <span key={number} className="fit__tile">
                    {number}
                  </span>
                ))}
              </span>
            ))}
          </Fragment>
        ))}
      </div>
      <ul className="visually-hidden">
        {rows.map((row) => (
          <li key={row.name}>{row.sentence}</li>
        ))}
      </ul>
    </div>
  );
}
