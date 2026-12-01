# Illustration catalogue

Each figure acts out one idea. Draw it as inline SVG or plain HTML and CSS,
in the design system's neutrals, with the accent on the one thing the reader
should follow: the learner, the chosen option, the active stage, the request.
Keep labels at 12px or more in the figure's own coordinates, and size the SVG
with a `viewBox` and `width:100%`, so it scales with the column.

Pick the form whose motion matches the claim. When a body screen would leave
most of a laptop screen empty, add a figure if one helps explain its idea.
Otherwise leave it plain; a quote or a list carries some screens better than a
drawing. A plain body screen takes its content's height.

| The section says | Figure | Motion | Final state |
| --- | --- | --- | --- |
| Progress through levels | A staircase with a labelled tread per level | The line draws in, a dot hops up each tread | Dot on the top tread, a small spark beside it |
| The answer sits between two extremes | A line with an end mark per extreme | A marker overshoots both ways, then settles | Marker on the middle label |
| Two things grow together | Two labelled bars on one scale | Both widths step up in sync, on a loop | Both bars long |
| Many signals build one picture | Labelled chips on the left, a ring on the right | Chips slide in one by one, curves draw to the ring, the ring fills | Ring three-quarters full |
| A process the reader should see work | A live miniature of the process, such as bars an insertion sort reorders | Runs step by step with the compared items in the accent, reshuffles, repeats | Sorted, in the text colour |
| A request passes through layers | Stacked layers with a wire beside them | A dot travels down and back, the governing layer glows as it passes | Dot beside the governing layer |
| Doing the work versus directing it | Two small panels | A pen line draws in one; an arrow draws from a figure to a block in the other | Both drawn |
| Staged steps with detail per stage | A pinned list of stages beside the text | The stage nearest the list's centre fills with the accent; other text fades by distance | Every stage readable |
| The closing line | The opening figure again, small | Draws in once | Same as its final state |

## Drawing rules

- Few shapes, drawn with confidence: a 2 to 3px stroke for lines, flat fills
  for areas, one radius family.
- One idea per figure. A legend or a paragraph inside the drawing means the
  figure is doing two jobs; move the words to the text.
- Text in SVG uses `font-family: var(--font-ui)` and `fill: var(--color-text)`
  or the muted token, so it follows the theme.
- Give a figure that carries meaning `role="img"` and an `aria-label` that
  states its point. Mark a decorative figure `aria-hidden="true"`.
- Use the author's own words for labels.
