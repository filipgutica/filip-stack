import { expect, type Page } from "@playwright/test";

// In-page jumps glide unless the reader asks for reduced motion. Wait until the page holds still across three
// 50ms intervals before measuring it or clicking, which would otherwise chase a moving target. It polls from
// here, because a page without JavaScript runs no animation frames for a script to wait on.
export const settleScroll = async (page: Page) => {
  for (let still = 0, last = -1; still < 3; ) {
    await page.waitForTimeout(50);
    const y = await page.evaluate(() => scrollY);
    still = y === last ? still + 1 : 0;
    last = y;
  }
};

// Steps shared by the hydrated and no-JavaScript tests of the lesson.
export const openGuideFromOverview = async (page: Page) => {
  await page
    .getByRole("region", { name: "Guides", exact: true })
    .getByRole("link", { name: "Agent-ready environments", exact: true })
    .click();
  await expect(page).toHaveURL("/filip-stack/agent-ready-environments/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Agent-ready environments",
  );
};

// The pillar map and the contents list jump to sections that keep the
// anchors the page has always published.
export const followPillarFromMap = async (
  page: Page,
  { link, anchor, heading }: { link: string; anchor: string; heading: string },
) => {
  await expect(
    page.getByRole("heading", { level: 3, name: /^Pillar \d:/ }),
  ).toHaveCount(8);
  await page
    .locator(".pillar-map")
    .getByRole("link", { name: link, exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`#${anchor}$`));
  await settleScroll(page);
  await expect(
    page.getByRole("heading", { name: heading, exact: true }),
  ).toBeInViewport();
};

export const openMaintenanceFromContents = async (page: Page) => {
  const contents = page.getByRole("navigation", {
    name: "On this page",
    exact: true,
  });
  const parts = [
    ["The idea", "#how-it-fits-together", "#who-does-what", "#when-each-piece-runs", "#why-agents-stop-early"],
    ["The pillars", "#principles", "#the-pillars", "#tell-check-bound", "#placement-advisory-or-enforced", "#review-the-proof"],
    ["Put it to work", "#where-to-start", "#audit-procedure", "#worked-example"],
    ["Keep it current", "#maintenance"],
  ] as const;
  const groups = contents.getByRole("group");
  await expect(groups).toHaveCount(parts.length);
  for (const [index, [name, ...anchors]] of parts.entries()) {
    const group = groups.nth(index);
    await expect(group).toHaveAccessibleName(name);
    expect(await group.getByRole("link").evaluateAll(
      (links) => links.map((link) => link.getAttribute("href")),
    )).toEqual(anchors);
    for (const anchor of anchors) await expect(page.locator(`main ${anchor}`)).toHaveCount(1);
  }
  const maintenance = contents.getByRole("link", {
    name: "Keeping guidance current",
    exact: true,
  });
  await maintenance.click();
  await expect(page).toHaveURL(/#maintenance$/);
  await settleScroll(page);
  await expect(
    page.getByRole("heading", { name: "Keeping guidance current", exact: true }),
  ).toBeInViewport();
  return maintenance;
};

export const expectSkillLinks = (page: Page) =>
  expect(
    page
      .getByRole("region", { name: "Next steps", exact: true })
      .getByRole("link", { name: "Skill source", exact: true }),
  ).toHaveAttribute(
    "href",
    "https://github.com/filipgutica/filip-stack/blob/main/skills/agent-ready-environments/SKILL.md",
  );
