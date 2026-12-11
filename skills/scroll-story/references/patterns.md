# Layout and motion patterns

Build from these patterns. They assume the design system's tokens
(`--color-*`, `--space-*`, `--text-*`, `--measure`, `--radius-*`); map the names
when the owning design system differs.

## Page shell

```css
.slide{min-height:100svh;display:flex;flex-direction:column;justify-content:center;
  padding-block:var(--space-16);
  padding-left:max(var(--space-6),env(safe-area-inset-left,0px));
  padding-right:max(var(--space-6),env(safe-area-inset-right,0px))}
.slide.plain{min-height:auto}
.col{width:100%;max-width:var(--measure);margin:0 auto;
  display:flex;flex-direction:column;gap:var(--space-6)}
.col>*{margin:0}
h2{font-size:clamp(1.75rem,4.5vw,var(--text-3xl))}
blockquote{font-size:clamp(1.5rem,4vw,var(--text-2xl));line-height:1.3}
@media (max-width:640px){
  .slide{min-height:auto;padding-inline:max(var(--space-4),env(safe-area-inset-left,0px))}
  .slide.cover{min-height:100svh}}
```

- The cover holds a small label, the title, the lede, a "Scroll to read" hint,
  and the opening figure, with the title before the figure in the HTML, so
  phones and screen readers reach the title first. It may split into two
  columns above 800px; use `order` there to place the figure.
- The column's gap sets one rhythm between its children. Default margins on
  `figure`, `blockquote`, `p`, and headings would add to it unevenly, so the
  shell zeroes them. Line up the inner padding of a header or brand bar with
  the column's content edge.
- Give a body section with no figure the `plain` class, so it takes its
  content's height at every width. The cover keeps a full screen.
- A thin fixed bar at the top shows reading progress with
  `transform:scaleX(scrollTop / (scrollHeight - clientHeight))`.
- Lists are plain: a bold term over a muted sentence, with no bullets or
  boxes. A caveat may take the design system's warning surface.

## Reveal with stagger

```css
.js .reveal>*,.js .reveal .stagger>*{opacity:0;transform:translateY(22px);
  transition:opacity .7s ease,transform .7s cubic-bezier(.2,.7,.2,1);
  transition-delay:calc(var(--i,0)*90ms)}
.js .reveal.in>*,.js .reveal.in .stagger>*{opacity:1;transform:none}
```

```js
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
if (!reduce && 'IntersectionObserver' in window) {
  document.documentElement.classList.add('js')
  document.querySelectorAll('.reveal').forEach(r => [...r.children].forEach((c, i) => c.style.setProperty('--i', i)))
  document.querySelectorAll('.stagger').forEach(s => [...s.children].forEach((c, i) => c.style.setProperty('--i', i + 2)))
  const revealObs = new IntersectionObserver(entries => entries.forEach(e => {
    if (e.isIntersecting) { e.target.classList.add('in'); revealObs.unobserve(e.target) }
  }), { threshold: .12 })
  document.querySelectorAll('.reveal').forEach(el => revealObs.observe(el))
}
```

Every motion rule sits under `.js`, so without JavaScript or with reduced
motion the page shows final states.

## Figure motions

- **Draw-in:** give the path `pathLength="1"`, then
  `.js .draw{stroke-dasharray:1;stroke-dashoffset:1}` and
  `.js .in .draw{animation:draw 1.4s cubic-bezier(.4,0,.2,1) forwards}` with
  `@keyframes draw{to{stroke-dashoffset:0}}`. Delay later strokes with a class.
- **Hop or settle:** set the final position as the element's base
  `transform`, the start position under `.js`, and animate with
  `animation: name 3s 1s cubic-bezier(.45,0,.3,1) both`. Use pixel
  `translate()` values in SVG user units. Overshoot once, then settle.
- **Pop:** a spark or check scales from 0 after the main motion ends.
- **Fill a ring:** a circle with `pathLength="1"`, rotated -90°, animating
  `stroke-dashoffset` from 1 to the share it represents.
- **Loops:** `.in` stays set after a figure leaves, so a loop keys on its own
  `live` class, which clears on exit. Mark the figure `data-loop` and run CSS
  loops under `.js .live`. Inside the `!reduce` block:

```js
const liveObs = new IntersectionObserver(es => es.forEach(e => {
  e.target.classList.toggle('live', e.isIntersecting)
  if (e.target === figure && e.isIntersecting && !timer) timer = setInterval(tick, 320)
  if (e.target === figure && !e.isIntersecting && timer) { clearInterval(timer); timer = null }
}))
document.querySelectorAll('[data-loop]').forEach(el => liveObs.observe(el))
```

Under reduced motion, render the loop's final state once and start no timer.

## Pinned scrollytelling

Use it when every stage has a paragraph of its own detail; short steps leave
blank screens between them.

Markup: a two-column grid. The left column holds the pinned list, with
`data-stage` on each item. The right column holds one `[data-step]` article per
stage, each about `42svh` tall, in a `.steps` wrapper padded `20svh` top and
bottom. On phones the list pins as a strip above the text, so the last step
ends right after its text. A sticky strip still overlaps that text before it
releases, so the strip fades out (`data-leaving`) once the last step's text reaches
it.

```css
.pin{position:sticky;top:calc(50svh - 6rem);align-self:start}
.pin [data-stage]{position:relative;overflow:hidden}
.pin [data-stage]>*{position:relative}
.pin [data-stage]::before{content:"";position:absolute;inset:0;background:var(--color-accent);
  transform:scaleX(0);transform-origin:0 50%;transition:transform .2s ease-out}
.pin [data-stage][data-active]{color:var(--color-accent-text)}
.pin [data-stage][data-active]::before{transform:scaleX(1)}
.pin{transition:opacity .2s}
.pin[data-leaving]{opacity:0;pointer-events:none}
@media (max-width:800px){
  .pin{top:0;z-index:5;display:flex;background:var(--color-bg)}
  .steps{padding-bottom:0}
  .steps>[data-step]:last-child{min-height:auto;padding-block:var(--space-12) var(--space-8)}}
```

```js
const pin = document.querySelector('.pin')
const stages = [...pin.querySelectorAll('[data-stage]')]
const steps = [...document.querySelectorAll('[data-step]')]
let queued = false
const sync = () => {
  queued = false
  const vh = innerHeight, p = pin.getBoundingClientRect(), t = steps[0].getBoundingClientRect()
  // Beside the text, read at the list's centre; as a strip above it, mid-way down the space below.
  const strip = p.left < t.right && p.right > t.left
  const line = strip ? p.bottom + (vh - p.bottom) / 2 : p.top + p.height / 2
  let best = 0, bestD = Infinity
  steps.forEach((s, i) => {
    const a = s.firstElementChild.getBoundingClientRect(), b = s.lastElementChild.getBoundingClientRect()
    const d = Math.abs((a.top + b.bottom) / 2 - line)
    s.style.opacity = Math.max(.75, 1 - d / (vh * .6)).toFixed(3)
    if (d < bestD) { bestD = d; best = i }
  })
  const last = steps[steps.length - 1].firstElementChild.getBoundingClientRect()
  pin.toggleAttribute('data-leaving', strip && last.top < p.bottom)
  stages.forEach((el, i) => el.toggleAttribute('data-active', i === best))
}
const queue = () => { if (!queued) { queued = true; requestAnimationFrame(sync) } }
addEventListener('scroll', queue, { passive: true })
addEventListener('resize', queue)
sync()
```

Label each stage with elements, such as `<i>1</i> <span>Learning</span>`, so
the label sits above the fill. The active stage is the step whose text centre
is nearest the **reading line**, measured every frame: the pinned list's centre
when the list sits beside the text, or the middle of the space below it when
it pins as a strip above the text. `story-check.mjs` applies the same rule. A trigger band at another height lets the list
and the text drift apart, and a slow highlight transition makes the drift
worse. The sync runs under reduced motion too: it changes state, not
position.

## Theme

Follow the viewer's theme through the design system's tokens. Add a theme
switch only when the user asks for one.
