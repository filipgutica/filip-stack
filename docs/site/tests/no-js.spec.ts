import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { guideRoutes, openPageType, pageTypes, routes, sidebarRoutes, widths } from "./pages";
import {
  expectSkillLinks,
  followPillarFromMap,
  openGuideFromOverview,
  openMaintenanceFromContents,
} from "./guide";

// The dark theme changes only color tokens, so layout and navigation run in one theme;
// the OS theme test below covers dark mode without JavaScript.
for (const width of widths)
  for (const entry of pageTypes) {
    test(`${entry.path || "overview"} is readable and navigable at ${width}px without JavaScript`, async ({
      page,
    }) => {
      await openPageType({ page, entry, width });
      await expect(page.getByRole("button", { name: /^Copy / })).toHaveCount(
        0,
      );
      if (width <= 800) await page.locator(".fg-site-rail > details > summary").click();
      const nav = page.getByRole("navigation", {
        name: "Documentation",
        exact: true,
      });
      await expect(nav.getByRole("link")).toHaveCount(sidebarRoutes.length);
      // A guide is not in the sidebar; its breadcrumb leads to the Guides page instead.
      if (guideRoutes.includes(entry.path)) {
        await expect(nav.locator('[aria-current="page"]')).toHaveCount(0);
        await expect(
          page.locator('nav[aria-label="Breadcrumb"] a[href="/filip-stack/guides/"]'),
        ).toHaveCount(1);
      } else {
        await expect(nav.locator('[aria-current="page"]')).toHaveAttribute(
          "href",
          `/filip-stack/${entry.path}`,
        );
      }
      // Every page below the home page names its path, ending at the current page.
      const trail = page.locator('nav[aria-label="Breadcrumb"]');
      if (entry.path) {
        await expect(trail.locator('[aria-current="page"]')).toHaveText(entry.title);
        await expect(trail.locator("a").first()).toHaveAttribute("href", "/filip-stack/");
      } else await expect(trail).toHaveCount(0);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await nav
        .getByRole("link", { name: "filip-stack CLI", exact: true })
        .click();
      await expect(page).toHaveURL("/filip-stack/cli/");
      await expect(page.locator("main h1")).toHaveText("filip-stack CLI");
    });
  }

// A skill page's lede is its README skill-table row. Read the rows as plain text here,
// apart from the site's catalog, so a page that stops showing its row fails.
const readmeLedes = new Map(
  readFileSync("../../README.md", "utf8")
    .split("\n")
    .flatMap((line) => {
      const row = line.match(/^\| `([a-z0-9-]+)` \| (.+) \|$/);
      if (!row) return [];
      const text = row[2]!
        .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
        .replaceAll("`", "");
      return [[row[1]!, text] as const];
    }),
);

test("all skill prose and README traits render without JavaScript", async ({
  page,
}) => {
  for (const route of routes.filter((route) => route.startsWith("skills/"))) {
    await page.goto(`/filip-stack/${route}`);
    const name = route.slice("skills/".length, -1);
    await expect(page.locator("main .lede")).toHaveText(
      readmeLedes.get(name) ?? `no README row for ${name}`,
    );
    await expect(page.locator("main > section > h2")).toHaveText([
      "What it does",
      "When to use it",
      "How it works",
      "What you get",
      "Related skills",
    ]);
    for (const section of await page.locator("main .prose").all())
      await expect(section).not.toBeEmpty();
    if (route === "skills/engineering/")
      await expect(page.locator("main .fg-site-facts")).toContainText(
        "Picked when a request matches",
      );
    if (route === "skills/simplify-pass/")
      await expect(page.locator("main .fg-site-facts")).toContainText(
        "Manual · /simplify-pass",
      );
    if (route === "skills/grill-me/") {
      const credit = page
        .locator("main .fg-site-facts > div")
        .filter({ hasText: "Adapted from" })
        .locator("dd");
      await expect(credit).toHaveText("grilling by Matt Pocock");
      await expect(
        credit.getByRole("link", { name: "grilling" }),
      ).toHaveAttribute(
        "href",
        "https://github.com/mattpocock/skills/tree/HEAD/skills/productivity/grilling",
      );
    }
    if (route === "skills/full-send/")
      await expect(
        page.locator("main .fg-site-facts").getByRole("link", { name: "full-send" }),
      ).toHaveAttribute(
        "href",
        "https://github.com/t3dotgg/tstack/tree/HEAD/skills/full-send",
      );
    if (route === "skills/walkthrough/")
      await expect(page.locator("main .fg-site-facts")).not.toContainText(
        "Adapted from",
      );
  }
  await page.goto("/filip-stack/");
  await expect(
    page
      .locator("#standalone .skill-rows li")
      .filter({
        has: page.getByRole("link", { name: "full-send", exact: true }),
      }),
  ).toContainText("Manual");
  await expect(
    page
      .locator("#standalone .skill-rows li")
      .filter({
        has: page.getByRole("link", { name: "babysit-pr", exact: true }),
      })
      .getByRole("link", { name: "tstack" }),
  ).toHaveAttribute("href", "https://github.com/t3dotgg/tstack");
});

test("native project menu and OS theme work without JavaScript", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/filip-stack/");
  const project = page.getByLabel("Project: Filip Stack", { exact: true });
  const menu = page.getByRole("navigation", { name: "Projects" });
  await project.click();
  await expect(menu.locator('[aria-current="page"]')).toHaveText("Filip Stack");
  await project.click();
  await expect(menu).toBeHidden();
  await expect(
    page.getByRole("navigation", { name: "Site links" }).getByRole("link"),
  ).toHaveText(["GitHub", "Releases", "Changelog"]);
  const background = () =>
    page
      .locator("body")
      .evaluate((element) => getComputedStyle(element).backgroundColor);
  const lightBackground = await background();
  await page.emulateMedia({ colorScheme: "dark" });
  await expect.poll(background).not.toBe(lightBackground);
});

test("the Workflow example pairs each request with its skill and the guides it reads", async ({
  page,
}) => {
  await page.goto("/filip-stack/");
  const workflow = page.locator("#workflow");
  const turns = workflow.locator(".flow > li");
  await expect(turns).toHaveCount(4);
  // A guide from another skill names its owner, so readers can find it.
  await expect(turns.nth(0)).toContainText("Write a spec");
  await expect(turns.nth(0)).toContainText("technical-prose.md from technical-writing");
  await expect(
    workflow.locator(".skill-rows").getByRole("link"),
  ).toHaveCount(5);
  await turns.nth(1).getByRole("link", { name: "engineering", exact: true }).click();
  await expect(page).toHaveURL("/filip-stack/skills/engineering/");
  await expect(page.locator("main h1")).toHaveText("engineering");
});

test("the lesson reads in full and its anchor links work without JavaScript", async ({
  page,
}) => {
  await page.goto("/filip-stack/");
  await openGuideFromOverview(page);
  // Readers get inline links and further reading, not the skill's citation keys.
  await expect(page.locator("main")).not.toContainText(/\[[AOSG]\d/);
  // The figure lists both outcomes for every problem instead of toggles.
  const figure = page.locator(".catch");
  await expect(figure.getByRole("button")).toHaveCount(0);
  await expect(figure.getByText("Without it", { exact: true })).toHaveCount(4);
  // The fix order counts steps 1 to 8, and each step names its pillar.
  const steps = page.locator(".order li");
  await expect(steps.locator(".order__step")).toHaveText(
    [1, 2, 3, 4, 5, 6, 7, 8].map((step) => `Step ${step}`),
  );
  await expect(steps.getByRole("link")).toHaveText(
    [7, 6, 3, 2, 5, 1, 8, 4].map((pillar) => `Pillar ${pillar}`),
  );
  // The timeline shows every stage of a task without JavaScript.
  await expect(
    page.getByRole("list", { name: "The path of one change, from first step to merge" }).getByRole("listitem"),
  ).toHaveCount(7);
  await expect(page.getByRole("heading", { level: 3, name: "New project", exact: true })).toBeVisible();
  // The published #scoring anchor still lands on the scoring rules.
  await expect(page.locator("#scoring")).toHaveText("How a pillar is scored");
  await expect(page.getByText(/Mark a pillar N\/A/)).toBeVisible();
  // Both audit kinds stay named now that the mode tabs are gone.
  await expect(page.getByText(/audits two things: the repository itself, and its agent/)).toBeVisible();
  await expect(page.getByText(/ships guidance, like Filip Stack, needs both\./)).toBeVisible();
  await followPillarFromMap(page, {
    link: "Reproducible environment Pillar 6",
    anchor: "pillar-6-reproducible-environment",
    heading: "Pillar 6: Reproducible environment",
  });
  const more = page
    .locator("#pillar-6-reproducible-environment")
    .locator("xpath=ancestor::article")
    .locator("details");
  await more.locator("summary").click();
  await expect(more.getByText(/throwaway host home/)).toBeVisible();
  await openMaintenanceFromContents(page);
  await expectSkillLinks(page);
});

test("the lesson contents follow the rail as a second phone disclosure without JavaScript", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/filip-stack/agent-ready-environments/");
  const rail = page.locator(".fg-site-rail > details");
  const disclosure = page.locator(".fg-site-rail + .fg-site-contents > details");
  await expect(rail).toHaveJSProperty("open", false);
  await expect(disclosure).toHaveJSProperty("open", false);
  await disclosure.locator("summary").click();
  await openMaintenanceFromContents(page);
  await expect(rail).toHaveJSProperty("open", false);
});
