import type { ReactNode } from "react";
import { Badge } from "@filipgutica/react-ui";
import { principlesOf } from "./pillars";
import PillarProgressFigure from "./PillarProgressFigure";

interface PillarSectionProps {
  number: number;
  title: string;
  job: "Tell" | "Check" | "Bound";
  /** File name in the skill's references directory; its stem is the anchor. */
  reference: string;
  referenceBase: string;
  who: ReactNode;
  when: ReactNode;
  check: ReactNode;
  good: ReactNode;
  children: ReactNode;
}

// One pillar: who builds it, when it runs, why it matters, and its audit check
// stay open; the longer "good looks like" list sits in a native disclosure
// that works without JS.
export default function PillarSection({
  number,
  title,
  job,
  reference,
  referenceBase,
  who,
  when,
  check,
  good,
  children,
}: PillarSectionProps) {
  const id = reference.replace(/\.md$/, "");
  const principles = principlesOf(number);
  return (
    <article className="pillar" aria-labelledby={id}>
      <div className="pillar__head">
        <h3 id={id}>
          Pillar {number}: {title}
        </h3>
        <Badge>{job}</Badge>
      </div>
      <p className="pillar__principles">
        <span className="pillar__label">Principles it serves</span> {principles.join(" · ")}
      </p>
      <dl className="pillar__facts">
        <div>
          <dt className="pillar__label">Who builds it</dt>
          <dd>{who}</dd>
        </div>
        <div>
          <dt className="pillar__label">When it runs</dt>
          <dd>{when}</dd>
        </div>
      </dl>
      <div className="prose">{children}</div>
      <p className="pillar__check">
        <span className="pillar__label">Audit check</span>
        {check}
      </p>
      <details className="pillar__more">
        <summary>What good looks like</summary>
        <div className="prose">{good}</div>
      </details>
      <a className="pillar__source" href={`${referenceBase}${reference}`}>
        Pillar {number} reference in the skill
      </a>
      <PillarProgressFigure number={number} job={job} />
    </article>
  );
}
