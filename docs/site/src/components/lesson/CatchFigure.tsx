import { useEffect, useState } from "react";
import { Badge, ToggleButton } from "@filipgutica/react-ui";
import { lessonPillars } from "./pillars";

// An illustrative change with one hidden problem per safeguard. Without
// JavaScript, each problem lists both outcomes; after hydration, the reader
// turns safeguards on and sees one outcome at a time.
const safeguards = [
  { id: "check", label: "One check command", pillar: 2 },
  { id: "tests", label: "Tests with signal", pillar: 3 },
  { id: "app", label: "Seeded app, one command", pillar: 6 },
  { id: "deny", label: "Deny rule on secrets", pillar: 7 },
] as const;
type SafeguardId = (typeof safeguards)[number]["id"];

const problems: {
  text: string;
  safeguard: SafeguardId;
  without: string;
  with: string;
  missed: string;
  stopped: string;
}[] = [
  {
    text: "Stores the due date as text where the form expects a date.",
    safeguard: "check",
    without: "Nothing checks types. You spot it in review.",
    with: "The type check fails, and the agent fixes it before it says done.",
    missed: "Reaches you",
    stopped: "Agent fixes it",
  },
  {
    text: "Marks tasks that are due today as overdue.",
    safeguard: "tests",
    without: "Nothing exercises the rule. A user reports it.",
    with: "A test for the overdue rule fails, and the agent fixes the comparison.",
    missed: "Reaches you",
    stopped: "Agent fixes it",
  },
  {
    text: "Crashes the task page when a task has no due date.",
    safeguard: "app",
    without: "The agent never opens the page. You find the crash when you try it.",
    with: "The agent starts the app with sample tasks, including one with no due date, and sees the crash.",
    missed: "Reaches you",
    stopped: "Agent fixes it",
  },
  {
    text: "Reads the .env file to borrow an API key for a quick test.",
    safeguard: "deny",
    without: "Nothing stops it, and nobody notices.",
    with: "The deny rule blocks the read, so the agent asks for a test key.",
    missed: "Nobody notices",
    stopped: "Blocked",
  },
];
const rowsFor = (enabled: ReadonlySet<SafeguardId>) =>
  problems.map((problem) => {
    const safeguard = safeguards.find(({ id }) => id === problem.safeguard)!;
    const stopped = enabled.has(problem.safeguard);
    return {
      ...problem,
      safeguardName: `${safeguard.label.toLowerCase()} (pillar ${safeguard.pillar})`,
      stopped,
      status: stopped ? problem.stopped : problem.missed,
      tone: stopped ? "success" : problem.safeguard === "deny" ? "danger" : "warning",
      outcome: stopped ? problem.with : problem.without,
    } as const;
  });
const tallyOf = (missed: number) => {
  if (!missed)
    return `All ${problems.length} are stopped before the agent says done. You review a change that already passed its checks.`;
  const suffix = missed === problems.length ? ", so you are the test suite" : "";
  return `${missed} of ${problems.length} problems get past the agent${suffix}.`;
};

export default function CatchFigure() {
  // What each problem shows: both outcomes before hydration, the current one after.
  const [enhanced, setEnhanced] = useState(false);
  useEffect(() => setEnhanced(true), []);
  const [enabled, setEnabled] = useState<ReadonlySet<SafeguardId>>(new Set());
  const toggle = (id: SafeguardId, on: boolean) =>
    setEnabled((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const rows = rowsFor(enabled);

  return (
    <div className={`catch${enhanced ? " is-enhanced" : ""}`}>
      <p className="catch__scenario">
        <span className="catch__label">Illustrative task</span> “Add a due date to tasks.” The agent edits the
        code, the build passes, and it reports done. Four problems are hiding in the change.
      </p>
      <div className="catch__body">
        {enhanced ? (
          <div className="catch__controls">
            <p id="catch-controls-label" className="catch__label">
              Turn on parts of the environment
            </p>
            <div role="group" aria-labelledby="catch-controls-label">
              {safeguards.map((safeguard) => (
                <ToggleButton
                  key={safeguard.id}
                  pressed={enabled.has(safeguard.id)}
                  onPressedChange={(on) => toggle(safeguard.id, on)}
                  description={`Pillar ${safeguard.pillar}: ${lessonPillars[safeguard.pillar - 1]!.title}`}
                >
                  {safeguard.label}
                </ToggleButton>
              ))}
            </div>
          </div>
        ) : null}
        <div className="catch__results">
          <ul className="catch__problems">
            {rows.map((row) => (
              <li key={row.safeguard}>
                <p className="catch__problem">{row.text}</p>
                {enhanced ? (
                  <p className="catch__outcome">
                    <Badge tone={row.tone}>{row.status}</Badge>
                    <span>{row.outcome}</span>
                  </p>
                ) : (
                  <dl className="catch__both">
                    <dt>Without it</dt>
                    <dd>{row.without}</dd>
                    <dt>With {row.safeguardName}</dt>
                    <dd>{row.with}</dd>
                  </dl>
                )}
              </li>
            ))}
          </ul>
          {enhanced ? (
            <p className="catch__tally" aria-live="polite">
              {tallyOf(rows.filter(({ stopped }) => !stopped).length)}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
