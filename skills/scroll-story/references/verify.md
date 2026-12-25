# Verification

Screenshots taken at load show hidden, unrevealed sections, so check the page
the way a reader moves through it: section by section, after motion settles.

## Tools

The checks need Playwright and an installed Chromium. Find a project with
`playwright` or `playwright-core` installed, or install it in a scratch
directory with `npm i playwright-core` and `npx playwright install chromium`.
Pass that directory as `--project`.

Serve the page over `file://` or a local server. Fetches to font hosts may
fail in a sandbox; that error is about the network, not the page.

## Story check

Run the bundled script from this skill's directory:

```sh
node scripts/story-check.mjs --file <page.html> --project <dir with playwright> \
  [--widths 390,1280] [--themes light,dark] [--settle 4500] [--out <dir>]
```

When the page needs a server, such as a site whose assets use root-relative
paths, serve it and pass its URL to `--file` instead.

For each width and theme it:

1. loads the page and records script errors;
2. checks that the page is no wider than the viewport;
3. scrolls each `.slide` and each `[data-step]` into view. When animations
   run as the section arrives, reveals and loops included, it pauses them on
   one shared timeline and saves a screenshot half-way (`-mid`) and at the
   end (`-end`; a loop ends after one lap), then resumes them where they
   were. It then waits for motion to settle and saves a screenshot;
4. when the page has a `[data-step]` sequence, sweeps through it in 40px steps
   and, at every position where the list is pinned, checks that exactly one
   stage is active, that it is the step nearest the reading line, and that
   its text is fully on screen. A sequence that never pins fails;
5. sweeps each `[data-chart]` down and back up from a fresh load. It measures every
   40px, alternating between a chart that has caught up with the scroll and
   one still gliding to it, and saves it part-way through a change
   (`-chart-<n>-moving`) and at its last values (`-chart-<n>-last`).

The chart sweep fails when:

- a number and the drawn length of its mark disagree, on the scale of the
  largest value held at either end;
- a position shows different values or text on the way back up;
- a label is under 12px on screen, cut off at the side, on another label, or
  half on a mark;
- values change while part of the chart is off screen, or the whole chart is
  never held in view at its first or last values;
- reduced motion shows anything but the last values, or keeps the scroll
  travel;
- the values never change, or a label is not one plain number.

It cannot tell whether the numbers match the author's, whether there is a
hold at each value in between, or whether a line or area chart is right.
Check those yourself against the source. [Charts](charts.md) names the
attributes it reads.

`--settle` is the wait in milliseconds before each screenshot. Set it longer
than the page's longest one-shot motion, delay included; the default fits a
3-second motion with a 1-second delay.

Each width also runs once with reduced motion, tagged `-reduce`, in the first
theme. It prints one line per failure and exits 1 when any check fails.

## Read the screenshots

Open every slide's screenshot at laptop width, and the screenshots for the
cover, each figure, and the pinned section at phone width. Check that:

- each figure shows its final state and its labels do not overlap;
- in each `-mid`, `-end`, and `-reduce` screenshot, no moving marker covers a
  label, and every label has its theme's colour. These catch
  what a final-state screenshot hides: a dot resting on a label, or a label
  coloured for the wrong theme;
- at laptop width, no body section is mostly empty. Judge the height
  between each body section's top and bottom padding, with or without a
  figure: not the padding itself, and not the blank screen around a short
  section that takes its content's height. A screenshot crops a section
  taller than the screen, so check that section's full height in the
  browser. For the pinned section, scroll it in the browser from its start
  to its end, counting the pinned figure wherever it stays visible, and look
  for empty stretches. A
  body section whose text and figure fill less than about half of that
  height is mostly empty: give it a figure that helps explain its idea, or
  a larger one, or remove a figure that does not help and let the section
  take its content's height. Then rerun these checks;
- in each `-chart-<n>-moving` screenshot, the main change is the one thing
  that stands out, the period says the values are in between, and names,
  title and units sit where they do in `-last`;
- text stays readable on its background in both themes;
- the phone layout stacks into one column with the figure inside or below the
  text, not beside it, and the cover shows its title before its figure.

## Account for interface checks

When the design system requires counts or accessibility checks, run
`interface-design`'s `ui-check.mjs` as that skill describes, and report its
results beside the story check.

## Report

State the commands, the widths and themes, and the result of each check.
Name what remains unchecked, such as smoothness on a real device.
