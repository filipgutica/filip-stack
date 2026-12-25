# Charts that move with the scroll

Use this when the author's own numbers change across a few periods or options
and the change is the point. A single set of numbers stays a static chart.
Never invent a value, and never add a chart the text does not need.

## Direct the change

- Name the one change the reader should leave with, such as "browser tests
  fell from 48 to 12 minutes". Give its bar the accent, and leave the other
  bars neutral. If two changes compete, use two screens.
- Move one step at a time, from one of the author's periods to the next. The
  scale, order, names and units stay still, so a bar grows only because its
  value did.
- Hold on each of the author's values for at least as much of the scroll as
  the move between them takes, and longest on the last. A reader can stop anywhere, so
  while the bars move, the period reads "March → April": the numbers in
  between are not data.
- Give the period its own line. Beside the title, a longer one can wrap and
  push every bar down mid-move.
- Values land without overshoot or bounce, which would show a number the
  author never gave.
- Keep the explanation in the text before the chart. Add a note about the
  change only at a hold.

## Build it

One function, `show`, sets every bar, number and period from one position. The
number sits after its bar in the same row, so it follows the bar's end. Give
none of them a CSS transition, a timer or a count-up of its own: each would
lag the scroll and show a number its bar does not match.

`smooth` glides that one position to the scroll over a few frames, so a wheel
notch does not jump the bars, and they still agree with their numbers on the
way. Spread each move over at least 300px of scroll. Size the track in `svh`:
`dvh` changes as a phone's address bar hides, which would shift the chart.

Write the last values in the HTML, so the chart is complete without scripts,
under reduced motion and on a short screen. The scroll travel exists only
under `[data-playing]`.

```html
<figure class="chart" data-chart>
  <div class="chart-view" role="img" aria-label="Median minutes per CI step, March to May. Browser tests fell from 48 to 12. The other steps fell by 2 or less.">
    <p class="chart-title">Median minutes per CI step <span data-period>May</span></p>
    <p class="row main" data-datum><span>Browser tests</span><span class="lane"><span class="bar" data-mark style="--share:.25"></span><span data-readout>12</span></span></p>
    <p class="row" data-datum><span>Build</span><span class="lane"><span class="bar" data-mark style="--share:.25"></span><span data-readout>12</span></span></p>
    <p class="row" data-datum><span>Unit tests</span><span class="lane"><span class="bar" data-mark style="--share:.1667"></span><span data-readout>8</span></span></p>
  </div>
</figure>
```

```css
.chart{margin:0}
.chart-view{display:grid;gap:var(--space-6)}
.chart-view p{margin:0}
[data-period]{display:block}
[data-period],[data-readout]{font-size:var(--text-2xl);font-weight:600;line-height:1.2}
[data-readout]{font-variant-numeric:tabular-nums}
.row{display:grid;gap:var(--space-2)}
.lane{display:flex;align-items:center;gap:var(--space-2)}
.bar{flex:none;height:clamp(2.5rem,9vh,4.5rem);width:calc((100% - 4rem) * var(--share));background:var(--color-border);border-radius:0 4px 4px 0}
.main .bar{background:var(--color-accent)}
.chart[data-playing]{height:360svh}
.chart[data-playing] .chart-view{position:sticky;top:0;min-height:100svh;align-content:center}
```

```js
import { scrub, valueAt } from './playback.mjs'
const chart = document.querySelector('.chart')
const periods = ['March', 'April', 'May']
const series = [[48, 45, 12], [14, 13, 12], [9, 9, 8]]
const top = 48
const format = new Intl.NumberFormat('en')
const rows = [...chart.querySelectorAll('[data-datum]')]
const show = (at) => {
  rows.forEach((row, i) => {
    const value = valueAt(at, series[i].map((v, k) => [k, v]))
    row.querySelector('[data-mark]').style.setProperty('--share', value / top)
    row.querySelector('[data-readout]').textContent = format.format(Math.round(value))
  })
  const from = Math.floor(at)
  chart.querySelector('[data-period]').textContent = at === from ? periods[from] : `${periods[from]} → ${periods[from + 1]}`
}
scrub({
  track: chart,
  smooth: true,
  still: '(prefers-reduced-motion: reduce), (max-height: 30rem)',
  draw: (progress) => show(valueAt(progress, [[0, 0], [.2, 0], [.36, 1], [.56, 1], [.76, 2], [1, 2]])),
  rest: () => show(periods.length - 1),
})
```

The last list is the pacing: each pair is a share of the scroll and a period,
and two pairs with the same period make a hold. `top` is the fixed scale, at
least the largest value in any period. Widen the `4rem` kept beside the bars
to fit the longest label. Round to the author's precision.

Inline [playback.mjs](../scripts/playback.mjs) above this code in the same
module script for a single file, without its `export` words. Leave the figure
and its ancestors free of reveal transforms and scrolling containers, as for
[playback](playback.md). See the
[live example](https://filipgutica.github.io/filip-stack/examples/scroll-chart.html).

## Mark it for the check

`story-check.mjs` sweeps each `[data-chart]` down and back up. Put
`data-chart` on the track, the element `scrub` receives. Put `data-datum` on each row, with one `data-mark` and one `data-readout` inside.
Use `data-chart="y"` for columns that grow upward. Marks start at zero, and
each label holds one number in one unit throughout, such as `$1,287`; put
other words in their own element.

The check covers bars and columns. For a line, area or share chart, leave the
attributes off, drive the shape and its label from the same position, and
compare screenshots at each hold, midway and on the way back up.
