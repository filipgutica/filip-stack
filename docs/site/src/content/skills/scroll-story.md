---
related: [interface-design]
---

## What it does

Give scroll-story a piece of writing, such as a proposal, explainer, guide, or
pitch, and say where it should go. The agent turns it into one page that reads
like a talk: each idea gets its own screen, and a small drawing beside it acts
the idea out as you scroll. The look comes from your design system.

## When to use it

Use it when you want to present or share an argument that people read top to
bottom.

> Use $scroll-story to turn this proposal into a page I can share.

If you have a short sequence of images, tell the agent where readers need
a closer look.

> Let me open the latch by scrolling. Pause just as the lever clears the catch.

Scroll back to see the lever return. Readers who turn motion off see the
open latch and the same explanation.

If your numbers change over time, ask for a chart that moves with the scroll.

> Show how each step's minutes changed from March to May. Browser tests are the point.

Try the [moving chart example](https://filipgutica.github.io/filip-stack/examples/scroll-chart.html).
The bars and their numbers move together, pause on each month, and retrace
when you scroll back. With motion turned off, you see the last month.

Use the dashboard, slides, or docs artifact types for data, decks, or editable
documents, and [interface-design](../interface-design/) for app screens.

## How it works

1. **Outline the screens.** Every section of your text maps to a screen. Your
   facts, order, and caveats stay; an idea that repeats across screens keeps
   one home and is cut from the rest.
2. **Pick the figures.** Each screen gets at most one illustration, such as a
   figure climbing stages or a marker settling between two extremes. A body
   section that would sit mostly empty gets a figure when one helps explain
   its idea; a body section without a figure shrinks to its text. Staged steps
   with a paragraph each get a pinned list that follows the text.
3. **Build and check.** A bundled script scrolls the page at phone and laptop
   widths in light and dark, and once with motion turned off. It saves
   screenshots, including each animation paused midway and at its end, and
   checks that the pinned list stays in step with the text. For a bar chart
   that moves, it scrolls down and back up to check that each number matches
   its bar and stays readable.
4. **Publish.** You get the link and a list of what was checked.

[SKILL.md](https://github.com/filipgutica/filip-stack/blob/main/skills/scroll-story/SKILL.md)
links the illustration catalogue, motion patterns, and verification steps.

## What you get

- One page with a screen per idea, in your design system's look.
- Motion that ends in a meaningful state, with still drawings for readers who
  turn motion off.
- Screenshots and check results at phone and laptop widths.
