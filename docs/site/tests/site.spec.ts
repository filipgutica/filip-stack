import { expect, test as base } from "@playwright/test";
import {
  guideRoutes,
  hydrated,
  openPageType,
  pageTypes,
  routes,
  sidebarRoutes,
  skillNames,
  themes,
  widths,
} from "./pages";
import {
  expectSkillLinks,
  followPillarFromMap,
  openGuideFromOverview,
  openMaintenanceFromContents,
  settleScroll,
} from "./guide";

// The project menu asks react-ui's site for the family list on every load. Answer it here, so the tests run offline.
const test = base.extend<{ projectList: void }>({
  projectList: [
    async ({ context }, use) => {
      await context.route("https://filipgutica.github.io/react-ui/projects.json", (route) =>
        route.fulfill({
          headers: { "access-control-allow-origin": "*" },
          json: [["filip-stack", "Filip Stack"], ["ui", "UI"]].map(([id, label]) => ({
            id,
            label,
            href: `https://filipgutica.github.io/${id}/`,
            repository: `https://github.com/filipgutica/${id}`,
          })),
        }),
      );
      await use();
    },
    { auto: true },
  ],
});

test("the lesson's figures and links work after hydration", async ({
  page,
}) => {
  await page.goto("/filip-stack/");
  await expect(
    page.locator("#standalone").getByRole("link", {
      name: "agent-ready-environments", exact: true,
    }),
  ).toHaveAttribute("href", "/filip-stack/skills/agent-ready-environments/");
  await openGuideFromOverview(page);
  await hydrated(page);

  const channels = page.locator(".channels > li");
  await expect(channels).toHaveCount(4);
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() =>
        channels.first().evaluate((element) =>
          getComputedStyle(element, "::before").content,
        ),
      )
      .toBe("none");
    for (const card of await channels.all()) {
      await expect(card).toHaveCSS("grid-template-columns", /^\d+(?:\.\d+)?px$/);
    }
  }
  const pillarLink = page.locator(".pillar-map").getByRole("link").first();
  await expect(pillarLink, "Pillar links keep a 44px minimum on phones").toHaveCSS(
    "min-height",
    "44px",
  );
  await page.setViewportSize({ width: 1280, height: 900 });

  const figure = page.locator(".catch");
  const tally = figure.locator(".catch__tally");
  await expect(tally).toHaveText(
    "4 of 4 problems get past the agent, so you are the test suite.",
  );
  const check = figure.getByRole("button", { name: /^One check command/ });
  await check.click();
  await expect(check).toHaveAttribute("aria-pressed", "true");
  await expect(tally).toHaveText("3 of 4 problems get past the agent.");
  await expect(figure.locator(".catch__problems > li").first()).toContainText(
    "Agent fixes it",
  );
  for (const name of [
    /^Tests with signal/,
    /^Seeded app, one command/,
    /^Deny rule on secrets/,
  ])
    await figure.getByRole("button", { name }).click();
  await expect(tally).toContainText("All 4 are stopped before the agent says done.");

  // Figure 1 answers when each piece runs: the path of one change to merge, with
  // each stage linking the pillars at work there.
  const timeline = page.getByRole("list", { name: "The path of one change, from first step to merge" });
  await expect(timeline.getByRole("listitem")).toHaveCount(7);
  await timeline
    .getByRole("listitem")
    .filter({ hasText: /^Merge/ })
    .getByRole("link", { name: "Pillar 7" })
    .click();
  await expect(page).toHaveURL(/#pillar-7-bounded-autonomy$/);
  await expect(
    page.getByRole("heading", { name: "Pillar 7: Bounded autonomy", exact: true }),
  ).toBeInViewport();

  await followPillarFromMap(page, {
    link: "Code shape Pillar 1",
    anchor: "pillar-1-code-shape",
    heading: "Pillar 1: Code shape",
  });
  const maintenance = await openMaintenanceFromContents(page);
  await expect(maintenance).toHaveAttribute("aria-current", "location");
  await expectSkillLinks(page);
});

// Slides stay hidden until they scroll into view, so printing and keyboard
// focus must show them without scrolling first.
test("the lesson's unrevealed slides show for print and keyboard focus", async ({ page }) => {
  const lesson = "/filip-stack/agent-ready-environments/";
  await page.goto(lesson);
  await expect(page.locator(".story.motion")).toHaveCount(1);
  const hiddenCount = () =>
    page.evaluate(() =>
      [...document.querySelectorAll(".reveal > *")]
        .filter((child) => getComputedStyle(child).opacity !== "1").length,
    );
  // Without this, the test could pass before any slide has faded out.
  await expect.poll(hiddenCount).toBeGreaterThan(0);
  await page.evaluate(() =>
    addEventListener("beforeprint", () => {
      const hidden = [...document.querySelectorAll(".reveal > *")]
        .filter((child) => getComputedStyle(child).opacity !== "1")
        .map((child) => `${child.parentElement?.getAttribute("aria-labelledby")} > ${child.tagName} ${getComputedStyle(child).opacity}`);
      document.body.dataset.hiddenWhenPrinting = hidden.join(", ");
    }),
  );
  await page.pdf();
  await expect(page.locator("body")).toHaveAttribute("data-hidden-when-printing", "");
  await expect(page.locator(".story.motion")).toHaveCount(1);

  // A fresh page, so printing cannot have revealed the slide already.
  await page.goto(lesson);
  await expect(page.locator(".story.motion")).toHaveCount(1);
  const link = page.locator("#principles-and-pillars ~ dl a").first();
  const rowAndListOpacity = (focus: boolean) =>
    link.evaluate((anchor: HTMLElement, focus) => {
      if (focus) anchor.focus({ preventScroll: true });
      const row = anchor.closest("dl > div")!;
      const list = anchor.closest("dl")!;
      return [getComputedStyle(row).opacity, getComputedStyle(list).opacity].join();
    }, focus);
  await expect.poll(() => rowAndListOpacity(false)).toBe("0,0");
  // Read in the same task as the focus: a scroll reveal would only fade it in later.
  expect(await rowAndListOpacity(true)).toBe("1,1");
});

test("a jump down the lesson shows the slides it glides past at once", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/filip-stack/agent-ready-environments/");
  await expect(page.locator(".story.motion")).toHaveCount(1);
  // Read in the same task as the click, before the glide has passed any slide.
  const hidden = await page.locator('main a[href="#maintenance"]').first().evaluate((link: HTMLElement) => {
    link.click();
    const target = document.getElementById("maintenance")!;
    return [...document.querySelectorAll(".reveal")]
      .filter((slide) => slide.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING)
      .flatMap((slide) => [...slide.children])
      .filter((child) => getComputedStyle(child).opacity !== "1").length;
  });
  expect(hidden).toBe(0);
});

test("the page and section navigation follow their reading orders", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/filip-stack/guides/");
  const guideHrefs = await page
    .locator("main .guide h2 a")
    .evaluateAll((links) => links.map((link) => link.getAttribute("href")));
  expect(guideHrefs).toEqual(["/filip-stack/agent-ready-environments/"]);
  const sidebar = await page
    .getByRole("navigation", { name: "Documentation", exact: true })
    .getByRole("link")
    .evaluateAll((links) => links.map((link) => link.getAttribute("href")));
  expect(sidebar).not.toContain(guideHrefs[0]);
  // The pager reads each guide right after the Guides page.
  const order = sidebar.flatMap((href) =>
    href === "/filip-stack/guides/" ? [href, ...guideHrefs] : [href],
  );
  expect(order).toHaveLength(routes.length);
  for (const [index, href] of order.entries()) {
    await page.goto(href!);
    if (!["/filip-stack/guides/", ...guideHrefs].includes(href)) {
      const sections = page.getByRole("navigation", { name: "On this page", exact: true });
      await expect(sections).toBeVisible();
      const headings = await page.locator("main h2").evaluateAll((elements) =>
        elements.map((element) => [element.textContent?.trim(), `#${element.id}`]),
      );
      expect(await sections.getByRole("link").evaluateAll((links) =>
        links.map((link) => [link.textContent?.trim(), link.getAttribute("href")]),
      ), href!).toEqual(headings);
    }
    const previous = page.locator('a[rel="prev"]');
    const next = page.locator('a[rel="next"]');
    if (index === 0) await expect(previous).toHaveCount(0);
    else await expect(previous).toHaveAttribute("href", order[index - 1]!);
    if (index === order.length - 1) await expect(next).toHaveCount(0);
    else await expect(next).toHaveAttribute("href", order[index + 1]!);
  }
});

test("the lesson contents open above main in a narrow frame", async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 900 });
  await page.goto("/filip-stack/agent-ready-environments/");
  const disclosure = page.locator(".fg-site-contents > details");
  await expect(disclosure).toHaveJSProperty("open", false);
  await disclosure.locator("summary").click();
  const contents = page.getByRole("navigation", { name: "On this page", exact: true });
  await expect(contents).toBeVisible();
  const contentsBox = (await contents.boundingBox())!;
  const mainBox = (await page.locator("main").boundingBox())!;
  expect(contentsBox.y + contentsBox.height).toBeLessThanOrEqual(mainBox.y);
});

test("the lesson's Back button returns from in-page jumps", async ({ page }) => {
  const lesson = "/filip-stack/agent-ready-environments/";
  const back = page.getByRole("button", { name: /^Back to / });
  const scrollY = () => page.evaluate(() => Math.round(window.scrollY));

  // Keyboard: Enter on a story link, then Tab reaches the button first, and
  // Enter on it brings back the address, the scroll position, and focus.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(lesson);
  await hydrated(page);
  const storyLink = page.locator('.story a[href="#who-does-what"]').first();
  await storyLink.scrollIntoViewIfNeeded();
  await settleScroll(page);
  const start = await scrollY();
  await storyLink.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#who-does-what$/);
  await settleScroll(page);
  await page.keyboard.press("Tab");
  await expect(back).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`${lesson}$`));
  await expect(back).toHaveCount(0);
  await expect(storyLink).toBeFocused();
  await expect.poll(scrollY).toBe(start);

  // Reading on for a few screens and then scrolling back to the start on your
  // own also retires the button, whether the scroll lands near the start or
  // passes it. Enter, unlike a test click, jumps without first scrolling the
  // link, so the jump starts at start.
  const scrollTo = (y: number) => page.evaluate((top) => window.scrollTo({ top, behavior: "instant" }), y);
  // Scroll events fire once a frame; let each position's event fire.
  const nextFrame = () => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  const readOn = async () => {
    await page.evaluate(() => window.scrollBy({ top: 3 * window.innerHeight, behavior: "instant" }));
    await nextFrame();
    await expect(back, "Reading on keeps the way back").toBeVisible();
  };
  await storyLink.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await expect(back).toBeFocused();
  await readOn();
  await scrollTo(start);
  await expect(back).toHaveCount(0);
  await expect(storyLink, "Focus leaves the retired button for the link").toBeFocused();
  expect(start, "The start is far enough down to scroll past it").toBeGreaterThan(300);
  await page.keyboard.press("Enter");
  await expect(back).toBeVisible();
  await readOn();
  await scrollTo(0);
  await expect(back).toHaveCount(0);

  // Phone: the page gains room at its end, so the footer clears the button.
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(lesson);
  await hydrated(page);
  await storyLink.scrollIntoViewIfNeeded();
  await storyLink.click();
  await expect(back).toBeVisible();
  await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
  const report = page.getByRole("link", { name: "Report an issue", exact: true });
  const bar = page.locator(".return-link");
  // One scroll, made as soon as the button shows: the room must already be there.
  await nextFrame();
  const [link, button] = await Promise.all([report.boundingBox(), bar.boundingBox()]);
  expect(link!.y + link!.height, "The whole footer link is above the Back button").toBeLessThanOrEqual(button!.y);
  await back.click();

  // Phone contents drawer: the link goes away with the drawer, so focus
  // returns to the button that opened it.
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  const trigger = page.getByRole("button", { name: "Documentation", exact: true });
  await trigger.click();
  await page
    .getByRole("dialog", { name: "Documentation" })
    .getByRole("navigation", { name: "On this page", exact: true })
    .getByRole("link", { name: "When each piece runs", exact: true })
    .click();
  await expect(page).toHaveURL(/#when-each-piece-runs$/);
  await back.click();
  await expect(page).toHaveURL(new RegExp(`${lesson}$`));
  await expect(trigger).toBeFocused();
});

test("the lesson's Back button returns to the start even mid-glide", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/filip-stack/agent-ready-environments/");
  await expect(page.locator(".story.motion")).toHaveCount(1);
  await page.evaluate(() => window.scrollTo({ top: 4000, behavior: "instant" }));
  await settleScroll(page);
  const start = await page.evaluate(() => Math.round(window.scrollY));
  await page
    .getByRole("navigation", { name: "On this page", exact: true })
    .getByRole("link", { name: "Keeping guidance current", exact: true })
    .click();
  await expect(page).toHaveURL(/#maintenance$/);
  // Press Back once the page has moved 200px. Reading the section's place in the same frame as the press
  // shows the press came mid-glide: the section is still below the screen.
  const sectionTopWhenPressed = await page.evaluate(async (start) => {
    while (window.scrollY <= start + 200) await new Promise((done) => requestAnimationFrame(done));
    const top = document.getElementById("maintenance")!.getBoundingClientRect().top;
    document.querySelector<HTMLButtonElement>(".return-link button")!.click();
    return top;
  }, start);
  expect(sectionTopWhenPressed).toBeGreaterThan(800);
  await settleScroll(page);
  expect(await page.evaluate(() => Math.round(window.scrollY))).toBe(start);
});

test("every route is reachable and marks only its current navigation link", async ({
  page,
}) => {
  await page.goto("/filip-stack/");
  for (const route of sidebarRoutes) {
    const nav = page.getByRole("navigation", {
      name: "Documentation",
      exact: true,
    });
    await nav.locator(`a[href="/filip-stack/${route}"]`).click();
    await expect(page).toHaveURL(`/filip-stack/${route}`);
    await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
    await expect(nav.locator('[aria-current="page"]')).toHaveAttribute(
      "href",
      `/filip-stack/${route}`,
    );
    await expect(nav.getByRole("link")).toHaveCount(sidebarRoutes.length);
    if (route.startsWith("skills/")) {
      await expect(page.locator("main h1")).toHaveText(route.split("/")[1]!);
      await expect(page.locator("main > section > h2")).toHaveText([
        "What it does",
        "When to use it",
        "How it works",
        "What you get",
        "Related skills",
      ]);
    }
  }
  for (const name of skillNames) {
    await expect(
      page
        .getByRole("navigation", { name: "Documentation", exact: true })
        .getByRole("link", { name, exact: true })
        .locator("code"),
    ).toHaveText(name);
  }
});

test("the Guides page lists each guide, and each guide leads back to it", async ({
  page,
}) => {
  await page.goto("/filip-stack/");
  await page
    .getByRole("navigation", { name: "Documentation", exact: true })
    .getByRole("link", { name: "Guides", exact: true })
    .click();
  await expect(page).toHaveURL("/filip-stack/guides/");
  const entries = page.getByRole("main").getByRole("article");
  await expect(entries).toHaveCount(guideRoutes.length);
  for (const [index, route] of guideRoutes.entries()) {
    await page.goto("/filip-stack/guides/");
    const entry = entries.nth(index);
    const title = entry.getByRole("heading", { level: 2 });
    await expect(entry).toHaveAccessibleName(await title.innerText());
    await expect(entry.locator("time")).toHaveAttribute("datetime", /^\d{4}-\d{2}-\d{2}$/);
    // The art repeats the title link for pointers only.
    await expect(entry.getByRole("link")).toHaveCount(1);
    await title.getByRole("link").click();
    await expect(page).toHaveURL(`/filip-stack/${route}`);
    await expect(
      page.getByRole("navigation", { name: "Documentation", exact: true }).locator('[aria-current="page"]'),
    ).toHaveCount(0);
    await page
      .getByRole("navigation", { name: "Breadcrumb", exact: true })
      .getByRole("link", { name: "Guides", exact: true })
      .click();
    await expect(page).toHaveURL("/filip-stack/guides/");
  }
});

test("copies install commands and command-table rows after hydration", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/filip-stack/");
  await hydrated(page);
  await page
    .locator("#install")
    .getByRole("button", { name: "Copy code" })
    .click();
  await expect(page.locator("#install").getByRole("status")).toHaveText("Code copied.");
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe(
      "claude plugin marketplace add filipgutica/filip-stack\nclaude plugin install workflow@filip-stack",
    );
  await page.goto("/filip-stack/cli/");
  await hydrated(page);
  await page
    .getByRole("button", {
      name: "Copy filip-stack field-guide-sync",
      exact: true,
    })
    .click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe("filip-stack field-guide-sync");
  await expect(
    page.getByRole("status").filter({ hasText: "filip-stack field-guide-sync copied." }),
  ).toHaveCount(1);
  for (const [skill, command] of [
    [
      "full-send",
      "npx skills add filipgutica/filip-stack -g -a claude-code codex -s full-send review-loop babysit-pr council -y",
    ],
    [
      "full-stop",
      "npx skills add filipgutica/filip-stack -g -a claude-code codex -s full-stop full-send review-loop babysit-pr council -y",
    ],
    [
      "hill-climb",
      "npx skills add filipgutica/filip-stack -g -a claude-code codex -s hill-climb council -y",
    ],
  ]) {
    await page.goto(`/filip-stack/skills/${skill}/`);
    await hydrated(page);
    await page.getByRole("button", { name: "Copy code", exact: true }).click();
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toBe(command);
  }
});

test("wide code scrolls inside a region keyboard readers can scroll", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto("/filip-stack/skills/grill-me/");
  const region = page.getByRole("region", { name: "How it works code" });
  expect(
    await region.evaluate((element) => element.scrollWidth > element.clientWidth),
  ).toBe(true);
  await region.focus();
  await page.keyboard.press("ArrowRight");
  await expect
    .poll(() => region.evaluate((element) => element.scrollLeft))
    .toBeGreaterThan(0);
});

test("the shared appearance picker persists dark across routes and resets to system", async ({
  page,
}) => {
  // System sets no attribute and the stylesheet follows the device, so check the
  // appearance that the page draws as well as the attribute.
  const expectTheme = async (choice: "dark" | "system", scheme: "light" | "dark") => {
    const html = page.locator("html");
    if (choice === "system") await expect(html).not.toHaveAttribute("data-theme");
    else await expect(html).toHaveAttribute("data-theme", choice);
    await expect(html).toHaveCSS("color-scheme", scheme);
    await expect(page.locator("body")).toHaveCSS(
      "background-color",
      scheme === "dark" ? "rgb(13, 16, 18)" : "rgb(244, 245, 246)",
    );
  };
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/filip-stack/");
  await hydrated(page);
  await expectTheme("system", "light");
  await page
    .getByRole("group", { name: "Color theme" })
    .getByRole("button", { name: "Dark theme" })
    .click();
  await expectTheme("dark", "dark");
  await page
    .getByRole("navigation", { name: "Documentation", exact: true })
    .getByRole("link", { name: "Field Guide", exact: true })
    .click();
  await expect(page).toHaveURL("/filip-stack/field-guide/");
  await hydrated(page);
  await expectTheme("dark", "dark");
  await page
    .getByRole("group", { name: "Color theme" })
    .getByRole("button", { name: "System theme" })
    .click();
  await expectTheme("system", "light");
  await page.emulateMedia({ colorScheme: "dark" });
  await expectTheme("system", "dark");
});

for (const { path, hash } of [
  { path: "cli/", hash: "commands" },
  { path: "agent-ready-environments/", hash: "maintenance" },
])
  test(`the skip link on ${path} scrolls from #${hash} back to the start of the content`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 640 });
    await page.goto(`/filip-stack/${path}#${hash}`);
    await hydrated(page);
    await expect(page.locator(`#${hash}`)).toBeInViewport();
    await settleScroll(page);
    const top = () => page.locator("main").evaluate((main) => main.getBoundingClientRect().top);
    expect(await top(), "The page opens below the start").toBeLessThan(-300);
    await page.getByRole("link", { name: "Skip to content" }).focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/#main$/);
    await settleScroll(page);
    // Main starts just under the header, so the browser puts it at its scroll padding, or shows the top of the page.
    const wanted = await page.locator("main").evaluate((main) => {
      const padding = Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
      return Math.min(main.getBoundingClientRect().top + scrollY, padding);
    });
    expect(Math.abs((await top()) - wanted)).toBeLessThan(2);
  });

test("on a phone, Previous and Next share one row", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/filip-stack/skills/engineering/");
  const prev = await page.locator('.pager a[rel="prev"]').boundingBox();
  const next = await page.locator('.pager a[rel="next"]').boundingBox();
  expect(next!.y).toBe(prev!.y);
  expect(next!.x).toBeGreaterThan(prev!.x + prev!.width);
});

test("the phone drawer supports escape, focus return, and cross-page navigation", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/filip-stack/");
  const trigger = page.getByRole("button", {
    name: "Documentation: Overview",
    exact: true,
  });
  const drawer = page.getByRole("dialog", { name: "Documentation" });
  await hydrated(page);
  await trigger.click();
  await expect(drawer).toBeVisible();
  await expect(drawer.getByRole("navigation").first()).toHaveAccessibleName("On this page");
  // The title, and the heading of the page list under the contents.
  await expect(drawer.getByText("Documentation", { exact: true }).filter({ visible: true })).toHaveCount(2);
  await expect(drawer.getByRole("navigation", { name: "Documentation", exact: true }).getByRole("link"))
    .toHaveCount(sidebarRoutes.length);
  // Tab stays in the drawer, or leaves the page for the browser's own controls.
  for (let index = 0; index < 8; index++) {
    await page.keyboard.press(index < 4 ? "Shift+Tab" : "Tab");
    expect(
      await drawer.evaluate(
        (element) => element.contains(document.activeElement) || !document.hasFocus(),
      ),
    ).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await drawer.getByRole("link", { name: "engineering", exact: true }).click();
  await expect(page).toHaveURL("/filip-stack/skills/engineering/");
  await expect(drawer).toBeHidden();
  await expect(page.locator("main h1")).toHaveText("engineering");
  await hydrated(page);
  await page
    .getByRole("button", { name: "Documentation: engineering", exact: true })
    .click();
  await expect(drawer.locator('[aria-current="page"]')).toHaveText(
    "engineering",
  );
  await drawer
    .getByRole("link", { name: "agent-ready-environments", exact: true })
    .click();
  await page.setViewportSize({ width: 320, height: 812 });
  const longLabel = page.getByRole("button", {
    name: "Documentation: agent-ready-environments",
    exact: true,
  });
  await expect(longLabel).toBeVisible();
  expect(
    await longLabel.evaluate((element) => element.scrollWidth <= element.clientWidth),
  ).toBe(true);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ).toBe(true);
  // A guide is not a sidebar row, so its trigger names only the rail.
  await page.goto("/filip-stack/agent-ready-environments/");
  await hydrated(page);
  await page.getByRole("button", { name: "Documentation", exact: true }).click();
  await drawer.getByRole("navigation", { name: "On this page", exact: true })
    .getByRole("link", { name: "Who does what", exact: true }).click();
  await expect(drawer).toBeHidden();
  await expect(page).toHaveURL(/#who-does-what$/);
  await expect(page.getByRole("heading", { name: "Who does what", exact: true })).toBeInViewport();
});

for (const theme of themes)
  for (const width of widths)
    for (const entry of pageTypes) {
      test(`${entry.path || "overview"} renders at ${width}px in ${theme} without overflow or runtime errors`, async ({
        page,
      }) => {
        const errors: string[] = [];
        page.on("pageerror", (error) => errors.push(error.message));
        page.on("console", (message) => {
          if (message.type() === "error" || message.type() === "warning")
            errors.push(message.text());
        });
        await page.emulateMedia({ colorScheme: theme });
        await openPageType({ page, entry, width });
        // A server and client mismatch is an error only once React has run.
        await hydrated(page);
        await expect(
          page.getByRole("group", { name: "Color theme" }),
        ).toBeVisible();
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);
        expect(errors).toEqual([]);
      });
    }

test("the design system page links the catalogue", async ({ page }) => {
  const site = "https://filipgutica.github.io/design-system/";
  // Keep the test offline: answer design system requests with a stub page.
  await page.route(`${site}**`, (route) => route.fulfill({ contentType: "text/html", body: "<title>Design system</title>" }));
  await page.goto("/filip-stack/design-system/");
  await expect(
    page.getByRole("main").getByRole("link", { name: "Component catalogue", exact: true }),
  ).toHaveAttribute("href", `${site}components.html`);
});

// A local copy of the button drifts from the library's raise, hover, and press.
test("actions with the button fill are library buttons", async ({ page }) => {
  test.setTimeout(90_000);
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" });
  for (const route of routes.map((route) => `/filip-stack/${route}`)) {
    await page.goto(route);
    await page.waitForLoadState("networkidle");
    const strays = await page.evaluate(() => {
      const probe = document.body.appendChild(document.createElement("span"));
      probe.style.background = "var(--color-accent)";
      const fill = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return [...document.querySelectorAll("a, button")]
        .filter(
          (element) =>
            getComputedStyle(element).backgroundColor === fill &&
            !element.closest(".fg-button"),
        )
        .map((element) => element.outerHTML.slice(0, 80));
    });
    expect(strays, route).toEqual([]);
  }
});
