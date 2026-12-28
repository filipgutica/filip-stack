import type { ComponentType } from "react";
import CoverFigure from "./components/lesson/CoverFigure";

export interface Guide {
  title: string;
  href: string;
  /** The day it was first published, as YYYY-MM-DD. */
  published: string;
  readingMinutes: number;
  summary: string;
  /** The guide's opening figure, shown in its static final state. */
  art: ComponentType;
}

export const guidesHref = "/filip-stack/guides/";

/** Newest first. The Guides page, the overview, and the pager read this list. */
export const guides: readonly Guide[] = [
  {
    title: "Agent-ready environments",
    href: "/filip-stack/agent-ready-environments/",
    published: "2026-11-02",
    readingMinutes: 17,
    summary:
      "Set up a repository so agents can verify their own work, with a worked audit.",
    art: CoverFigure,
  },
];

export const guideAt = (href: string): Guide => {
  const guide = guides.find((candidate) => candidate.href === href);
  if (!guide) throw new Error(`The guides list has no guide at ${href}.`);
  return guide;
};

export const formatGuideDate = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
