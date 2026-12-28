import { readdirSync } from "node:fs";
import { expect, type Page } from "@playwright/test";

export const pageTypes = [
  { path: "", title: "Skills and setup for Claude and Codex." },
  { path: "cli/", title: "filip-stack CLI" },
  { path: "design-system/", title: "Design system" },
  { path: "field-guide/", title: "Field Guide" },
  { path: "workflow-analytics/", title: "Workflow Analytics" },
  { path: "guides/", title: "Guides" },
  { path: "agent-ready-environments/", title: "Agent-ready environments" },
  { path: "skills/engineering/", title: "engineering" },
  { path: "skills/full-send/", title: "full-send" },
  { path: "skills/grill-me/", title: "grill-me" },
];
export const skillNames = [
  ...readdirSync("../../plugins/workflow/skills"),
  ...readdirSync("../../skills"),
].filter((name) => !name.startsWith("."));
export const routes = [
  "",
  "cli/",
  "design-system/",
  "field-guide/",
  "workflow-analytics/",
  "guides/",
  "agent-ready-environments/",
  ...skillNames.map((name) => `skills/${name}/`),
];
/** Guides are listed on the Guides page, not in the sidebar. */
export const guideRoutes = ["agent-ready-environments/"];
export const sidebarRoutes = routes.filter((route) => !guideRoutes.includes(route));
export const widths = [320, 390, 768, 801, 1280];
export const themes = ["light", "dark"] as const;

/** Waits until React runs the page: Astro then removes the attribute. The theme picker and buttons are in the server's HTML, so seeing them proves nothing. */
export const hydrated = (page: Page) =>
  expect(page.locator("astro-island")).not.toHaveAttribute("ssr");

/** Opens one page type at a viewport width and waits for its heading. */
export const openPageType = async ({
  page,
  entry,
  width,
}: {
  page: Page;
  entry: (typeof pageTypes)[number];
  width: number;
}) => {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`/filip-stack/${entry.path}`);
  await expect(page.locator("main h1")).toHaveText(entry.title);
};
