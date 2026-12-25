---
related: [hill-climb, review]
---

## What it does

Give interface-design a screen, user flow, or running URL to design, build,
review, or check, along with the user's task. The agent follows your
repository's design system, falling back to the
[design system](../../design-system/) plugin when the repository has none and
the plugin is installed, plus UX laws, craft rules, and WCAG 2.2 AA. Without a
design system, it uses no house style and notes once that the plugin is
missing. Depending on the request, it designs or builds a UI, reviews screens,
or runs browser checks on a live app. You get a design plan, impact-ranked
findings, or check results with screenshots and gaps.

## When to use it

Install the skill, then ask to design, build, review, or check an interface
with the screens and user task:

> Review the checkout flow in `src/checkout/` and rank what to fix.

For measured improvement rounds, pair it with [hill-climb](../hill-climb/).

Browser checks need the app running and `playwright` or `@playwright/test` in
the target project. The target project also needs `@axe-core/playwright` for
the accessibility script. Both drive a real browser, so they work with any web
framework.

## How it works

Every route starts from the user's task and covers loading, empty, error, and
success states across keyboard, touch, 320px, 375px, desktop widths, light and
dark themes where supported, and reduced motion. Safety and accessibility
outrank visual taste.

**Design or build.** The agent sketches the layout in the design system's
tokens when available and revises generic or templated parts. For a new flow, it
borrows structure from real apps and keeps your design system's look. When asked
to build, it implements the UI and critiques screenshots at 375px and desktop
widths in supported light and dark themes.

**Critique.** Builds and reviews of a page or screen use the same four checks:

| Check | What it can catch |
| --- | --- |
| Swap in a competitor's name | A product page headed "Everything in one place", which any rival could claim |
| View at quarter size, then full size | A decoration that outweighs the main action, then a misaligned label |
| Fix the weakest view | A strong desktop page whose phone layout buries the Book button |
| Remove once more | A "Welcome back" line that helps nobody finish the task |

Forms and lists skip the competitor check, because a familiar layout helps
there. Consent, cost, safety, error, and recovery text always stays.

**Review.** Each finding names a real element and the failed rule (such as WCAG
2.2 AA or Nielsen's heuristics), and flags templated patterns like all-caps
labels, colored left bars, or a badge on every row unless they serve the
content, brief, or design system. It also looks for stacked dialogs, layouts
that jump while loading, and rows where only a small link is clickable. Taste
calls stay separate.

**Check.** Two bundled scripts inspect a running UI:

- `ui-check.mjs` runs axe-core (WCAG 2.0 to 2.2 A and AA), checks sideways
  scrolling, saves screenshots, optionally checks tokens (`--tokens`), and with
  `--count` counts visible words, boxes, and controls without screen-reader-only
  text. Counts never fail a run. With `--breakpoints auto`, it also checks 1px
  below, at, and 1px above each width where the layout changes, which catches a
  page that fits at 375px and 1280px but breaks at 768px. It saves one small
  overview image of the phone and desktop pages, so repeated sections and
  cut-off content stand out.
- `ui-modes.mjs` checks 375px layouts under reduced motion, dark mode, 200%
  text, and grayscale, and runs Playwright tasks when supplied via `--tasks`.

Automated tools catch only part of accessibility issues (57% in Deque's 2021
study), so a clean run is not proof and `ui-check.mjs` prints what it did not
check.

[SKILL.md](https://github.com/filipgutica/filip-stack/blob/main/skills/interface-design/SKILL.md)
links the review questions and browser-check steps.

## What you get

- **Design or build:** hierarchy, flow, edge states, and the riskiest
  assumption to test.
- **Review:** impact-ranked findings with element, failed rule, fix, and
  verification step.
- **Check:** commands, results, screenshots, covered widths and themes, and
  unchecked items.

Laws and standards guide decisions without proving usability, and an unrun
check never counts as a pass. The agent does not invent user research.
