---
name: scroll-story
description: Build a scroll-driven page that presents one idea read top to bottom, such as a proposal, explainer, guide, essay, or pitch, with one idea per screen, illustrations that act out each section, and scroll-triggered motion. Use when asked to present, publish, or share such a piece as an interactive page or artifact. Dashboards, slide decks, editable documents, and app interfaces have their own types and skills.
---

# Scroll story

Turn a piece of writing into a paper that reads like a talk: each section
arrives as its own screen, and each drawing acts out the idea beside it. The
reader scrolls; the page does the presenting.

The writing is the content. Keep the author's facts, wording, order, and
caveats. Tighten sentences only where a screen needs it, and cut repeats as
step 1 says. Add no examples, quotes, or data the author did not give, and no
table beyond one that lays out a comparison the author makes.

## Precedence

1. The user's request and the author's text.
2. The look from the owning design system: the repository's own, else the
   design-system plugin's design language (`$design-system:design-system`) when
   that plugin is installed, in its long-form article format. Use its tokens,
   type, neutrals, and accent. With neither, use no house style and say once
   that the design-system plugin is missing.
3. This skill's layout and motion rules.

When the page ships as a claude.ai Artifact, make the Artifact tool's required
calls and keep its page contract (allowed hosts, safe-area padding, title,
theme handling). For this kind of page, this skill replaces the quickstart's
page-design advice: no hero picture taking half the first screen, no dense
dashboard voice, and no extra charts.

## Steps

1. **Outline the screens.** Split the text into screens of one idea each: a
   heading, at most about 120 words, and at most one figure. Mark the one or
   two lines that carry the argument for a large quote. Then list each idea
   with every screen it appears on, and give an idea that appears on two or
   more screens one home screen: cut it from the others, or merge those
   screens. A reader who meets the same point twice starts skimming. Done
   when every section of the source maps to a screen, every fact survives
   once, and no idea appears on two screens.
2. **Pick one illustration per screen.** For each screen, name the motion that
   acts out its idea, and keep it the one main change on that screen. When a
   body section's content would leave most of a laptop screen empty, add a
   figure if one helps explain its idea. A body section without a figure
   takes its content's height. Read
   [the illustration catalogue](references/illustrations.md) to choose. A
   staged progression (levels, phases, a pipeline) whose every stage carries
   a paragraph of its own detail gets a pinned scrollytelling graphic; stages
   of a line or two get a static figure, such as the staircase.
   When the reader should control a continuous move through supplied frames,
   use [Scroll playback](references/playback.md). Map scroll position to frames
   and hold on the key views. Keep the final still at normal content height
   for reduced motion, missing frames or disabled scripts. When the author's
   own numbers change across periods or options, use
   [Charts that move with the scroll](references/charts.md). Done when each
   figure maps to one idea, its final state works without motion, and no
   body section is mostly empty.
3. **Build the page.** Read [layout and motion patterns](references/patterns.md)
   and build from them: one reading column at the design system's measure, a
   full-screen section per idea, no cards, panels, or side-by-side columns
   except inside a figure. Two exceptions: the cover may split title and
   figure on wide screens, and a body section takes its content's height on
   phones, and at every width when it has no figure, so short screens do not
   leave gaps. The cover keeps a full screen. Inline the design tokens: for
   the design-system plugin, `language/tokens.css` sits at `../../language/tokens.css` from its
   skill's base directory. Done when the page has only bundled assets and
   allowed font and script hosts. Inline sequence images as data URLs
   for single-file delivery.
4. **Verify.** Read [verification](references/verify.md) and run its checks at
   phone and laptop widths in light and dark themes. Done when there is no
   horizontal overflow, no script error, every animated figure reaches its
   final state, the pinned-sync sweep reports no bad positions while the
   graphic is pinned, no body section is mostly empty at laptop width, and
   the mid-motion and reduced-motion screenshots show no marker resting on a
   label and every label in its theme colour.
   A moving chart also passes the chart sweep, down and back up.
   Fix and rerun until it does.
5. **Publish and report.** Publish to the destination the user named. Report
   the link, what each screen's figure shows, what you checked and at which
   sizes, and what you could not check, such as smoothness on a real phone.

## Motion rules

- Motion explains: each animation ends in a state that states the section's
  point, such as the student on the top step or the marker settled beside
  "governed".
- One main change per screen. It moves first and furthest. Supporting parts
  arrive after it with less motion, and everything else stays still. In a
  chart all bars move together, and the accent marks the main one. Cut
  motion that does not help explain the section.
- A chart's bars, numbers and period come from one scroll position, so they
  always agree and scrolling back retraces them.
- The static final state is the default. Add motion only when JavaScript runs
  and the reader has not asked for reduced motion.
- Loops run only while their figure is on screen.
- A pinned graphic follows the step whose text is nearest its reading line
  on every frame, as the patterns define it, with no separate trigger line.
