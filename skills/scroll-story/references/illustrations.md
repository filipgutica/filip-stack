# Illustration catalogue

Each figure acts out one idea. Draw it as inline SVG or plain HTML and CSS,
in the design system's neutrals, with the accent on the one thing the reader
should follow: the learner, the chosen option, the active stage, the request.
Keep labels at 12px or more in the figure's own coordinates, and size the SVG
with a `viewBox` and `width:100%`, so it scales with the column.

Pick the form whose motion matches the claim. When a body section would
leave most of a laptop screen empty, add a figure if one helps explain its
idea; a quote or a list carries some screens better than a drawing. A body
section without a figure takes its content's height.

| The section says | Figure | Motion | Final state |
| --- | --- | --- | --- |
| Progress through levels | A staircase with a labelled tread per level | The line draws in, a dot hops up each tread | Dot on the top tread, a small spark beside it |
| The answer sits between two extremes | A line with an end mark per extreme | A marker overshoots both ways, then settles | Marker beside the middle label |
| Two things grow together | Two labelled bars on one scale | Both widths step up in sync, on a loop | Both bars long |
| Many signals build one picture | Labelled chips on the left, a ring on the right | Chips slide in one by one, curves draw to the ring, the ring fills | Ring three-quarters full |
| The author's own numbers change across periods or options | [A chart that moves with the scroll](charts.md) | Bars and their numbers move together, one period at a time | The last values, held |
| A process the reader should see work | A live miniature of the process, such as bars an insertion sort reorders | Runs step by step with the compared items in the accent, reshuffles, repeats | Sorted, in the text colour |
| A request passes through layers | Stacked layers with a wire beside them | A dot travels down and back, the governing layer glows as it passes | Dot beside the governing layer |
| A cycle that repeats, such as a work loop | Labelled stops round a loop, with a dot | The dot circles; each stop lights as the dot reaches it, then dims ([lit loop](#lit-loop)) | Every stop plain, the dot in a gap between two stops |
| Two options compared | A table that lays out a comparison the author makes: one row per question, one column per option. On phones each row stacks its answers under its question, each answer labelled with its option | Rows stagger in from the top | Every row shown |
| Same parts, different brand | The shared shapes, then each brand's own parts | The shared shapes draw in first, then only the parts that differ pop in | Each brand's version complete |
| Doing the work versus directing it | Two small panels | A pen line draws in one; an arrow draws from a figure to a block in the other | Both drawn |
| Staged steps with detail per stage | A pinned list of stages beside the text | The stage nearest the list's centre fills with the accent; other text fades by distance | Every stage readable |
| The closing line | The opening figure again, small | Draws in once | Same as its final state |

## Drawing rules

- Few shapes, drawn with confidence: a 2 to 3px stroke for lines, flat fills
  for areas, one radius family.
- One idea per figure. A legend or a paragraph inside the drawing means the
  figure is doing two jobs; move the words to the text.
- Text in SVG uses `font-family: var(--font-ui)` and `fill: var(--color-text)`
  or the muted token, so it follows the theme. Scope that rule to the
  figure's class, and give a label with a fixed colour, such as white on the
  accent, `style="fill:#fff"`: any CSS rule, page-wide `svg text` included,
  beats a `fill="#fff"` attribute.
- A moving marker passes behind labels, never over them: draw it before the
  boxes and labels in the SVG. Wherever it rests, under reduced motion
  included, it sits in a gap, clear of every label.
- A dashed line keeps its dashes only without `.draw`: the draw-in's
  `stroke-dasharray:1` replaces the dash pattern. Fade a dashed line in.
- A CSS rule reaches a `<use>` copy only when its whole selector matches
  inside the referenced shapes, such as `.shape` or `#icon .shape`. A
  selector that needs an ancestor outside them, such as `.figure-b .shape`
  or a theme class, colours the source and leaves the copy black. To style a
  copy from outside, colour the source shapes with `fill="currentColor"` or
  `style="fill:var(--color-text)"` so they inherit from the `<use>`, or draw
  the shapes again in place.
- Give a figure that carries meaning `role="img"` and an `aria-label` that
  states its point. Mark a decorative figure `aria-hidden="true"`.
- Use the author's own words for labels.

## Lit loop

Each stop runs one animation lasting a full lap, offset by its share of the
lap, so it lights as the dot arrives on every lap, not only the first. Its
first keyframe is the stop's plain look, and `backwards` fill holds that look
through the delay, so no stop flashes before its turn. Each delay starts 2%
of a lap early and the light peaks at 2%, so the stop is lit as the dot
arrives. The dot runs the same lap from stop 0, and the stops sit evenly
round the loop from there.

```html
<svg class="loop" data-loop viewBox="0 0 320 240" style="--lap:6s;--stops:4">
  <g class="spin"><circle class="dot" …/></g>
  <rect class="stop" style="--k:0" …/><text …>Plan</text>
  …
</svg>
```

```css
.js .loop.live .stop{animation:light var(--lap) linear infinite backwards;
  animation-delay:calc((var(--k) / var(--stops) - .02) * var(--lap))}
@keyframes light{0%,24%,100%{fill:var(--color-surface)}2%,14%{fill:var(--color-accent)}}
.spin{transform-box:view-box;transform-origin:160px 120px}
.js .loop.live .spin{animation:spin var(--lap) linear infinite}
@keyframes spin{to{transform:rotate(360deg)}}
```

`live` lands on the `data-loop` element itself, so the selector is
`.loop.live`. The dot starts at stop 0 and the group turns about the loop's
centre, here `160px 120px` in the `viewBox`. Set `--k` to each stop's index, 0 for the first; its negative
delay starts the first stop already on its way.
