---
name: scroll-story
description: Build a scroll-driven page that presents one idea read top to bottom, such as a proposal, explainer, guide, essay, or pitch, with one idea per screen, illustrations that act out each section, and scroll-triggered motion. Use when asked to present, publish, or share such a piece as an interactive page or artifact. Dashboards, slide decks, editable documents, and app interfaces have their own types and skills.
---

# Scroll story

Turn a piece of writing into a paper that reads like a talk: each section
arrives as its own screen, and each drawing acts out the idea beside it. The
reader scrolls; the page does the presenting.

The writing is the content. Keep the author's facts, wording, order, and
caveats. Tighten sentences only where a screen needs it. Add no examples,
quotes, tables, or data the author did not give.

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
   two lines that carry the argument for a large quote. Done when every
   section of the source maps to a screen and nothing in the source is left
   out.
2. **Pick one illustration per screen.** For each screen, name the motion that
   acts out its idea. A screen whose content leaves most of a laptop screen
   empty gets a figure in that space. Leave a screen plain only when its
   content fills the screen or no figure would add to its idea; a plain
   screen takes its content's height. Read
   [the illustration catalogue](references/illustrations.md) to choose. A
   staged progression (levels, phases, a pipeline) gets a pinned
   scrollytelling graphic. Done when each figure maps to one idea, each
   figure shows its final state without motion, and no screen is mostly
   empty.
3. **Build the page.** Read [layout and motion patterns](references/patterns.md)
   and build from them: one reading column at the design system's measure, a
   full-screen section per idea, no cards, panels, or side-by-side columns
   except inside a figure. Two exceptions: the cover may split title and
   figure on wide screens, and a body section takes its content's height on
   phones, and at every width when step 2 leaves it plain, so short screens
   do not leave gaps. The cover keeps a full screen. Inline the design tokens: for the design-system
   plugin, `language/tokens.css` sits at `../../language/tokens.css` from its
   skill's base directory. Done when the page has no external assets beyond
   allowed font and script hosts.
4. **Verify.** Read [verification](references/verify.md) and run its checks at
   phone and laptop widths in light and dark themes. Done when there is no
   horizontal overflow, no script error, every animated figure reaches its
   final state, the pinned-sync sweep reports no bad positions while the
   graphic is pinned, and no screen is mostly empty at laptop width. Fix and
   rerun until it does.
5. **Publish and report.** Publish to the destination the user named. Report
   the link, what each screen's figure shows, what you checked and at which
   sizes, and what you could not check, such as smoothness on a real phone.

## Motion rules

- Motion explains: each animation ends in a state that states the section's
  point, such as the student on the top step or the marker settled on
  "governed".
- The static final state is the default. Add motion only when JavaScript runs
  and the reader has not asked for reduced motion.
- Loops run only while their figure is on screen.
- A pinned graphic follows the step whose text is nearest its reading line
  on every frame, as the patterns define it, with no separate trigger line.
