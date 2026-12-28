import PillarTags from "./PillarTags";

// Figure 1 answers "when does each piece run": the path one code change takes,
// from the agent's first step to merge. Setup comes before the path, and
// maintenance runs on its own schedule, so both sit outside the numbered list.
// The path is the page's pinned scrollytelling: the stage list stays in view
// while each stage's text scrolls past, and useScrollStory marks the stage
// being read; every step stays at full contrast. Without JavaScript every
// stage stays readable.
const setup = {
  label: "Before any change",
  text: "You, or an agent you ask, set up what the path relies on: one command that installs and starts the app with sample data, the check command, tests, deny rules, and the instruction files.",
  pillars: [6, 2, 3, 7, 4, 1],
};
const path = [
  {
    stage: "The agent starts",
    who: "The host",
    what: "Loads the instruction files it is set up to read, such as AGENTS.md, and skill descriptions.",
    pillars: [4],
  },
  {
    stage: "It edits and runs commands",
    who: "Sandbox, deny rules, hooks",
    what: "Allow or block each command and file access.",
    pillars: [7],
  },
  {
    stage: "It checks its work",
    who: "The agent",
    what: "Runs the check command and tests. When the change affects the running app, starts it with sample data and looks.",
    pillars: [2, 3, 6],
  },
  {
    stage: "It says it is done",
    who: "A Stop hook, if set up",
    what: "Runs the check command again. A failure sends the agent back to work.",
    pillars: [2, 3],
  },
  {
    stage: "A pull request opens",
    who: "Required CI",
    what: "CI reruns the checks. The pull request carries the proof: an end result, a reproducible run, and the key metrics the change can move.",
    pillars: [2, 3, 5],
  },
  {
    stage: "Independent agents review it",
    who: "Reviewer agents in a fresh context",
    what: "A reviewer that never saw the author's reasoning checks the diff against its spec, read-only, and runs each review angle the diff triggers. Its findings are verified before anyone fixes them.",
    pillars: [5],
  },
  {
    stage: "Merge",
    who: "Repository rules and a person",
    what: "The rules block the merge until checks pass and a person checks the proof and approves the latest changes, or has authorized the merge in advance within enforced limits.",
    pillars: [5, 7],
  },
];
const schedule = {
  label: "On a schedule",
  text: "Whoever maintains the guidance re-audits, and tests whether it still helps after a model release.",
  pillars: [8],
};

export default function TimelineFigure() {
  return (
    <div className="path">
      <p className="path__band">
        <span className="path__label">{setup.label}</span>
        <span>{setup.text}</span>
        <PillarTags pillars={setup.pillars} />
      </p>
      <div className="path__story">
        {/* The stage names repeat in the steps, so assistive tech reads them once. */}
        <ol className="pin" aria-hidden="true">
          {path.map((step, index) => (
            <li key={step.stage} data-stage>
              <i>{index + 1}</i> <span>{step.stage}</span>
            </li>
          ))}
        </ol>
        <ol className="timeline steps" aria-label="The path of one change, from first step to merge">
          {path.map((step) => (
            <li key={step.stage} className="timeline__stage" data-step>
              <span className="timeline__when">
                <strong>{step.stage}</strong>
                <span className="timeline__who">{step.who}</span>
              </span>
              <span className="timeline__what">{step.what}</span>
              <PillarTags pillars={step.pillars} />
            </li>
          ))}
        </ol>
      </div>
      <p className="path__band">
        <span className="path__label">{schedule.label}</span>
        <span>{schedule.text}</span>
        <PillarTags pillars={schedule.pillars} />
      </p>
    </div>
  );
}
