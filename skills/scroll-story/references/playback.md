# Scroll through a sequence

Use this for a continuous change a reader needs to inspect, such as a latch
opening. Keep the explanation in the reading column. For paragraphs about
discrete stages use the pinned list in [patterns](patterns.md) instead.

Choose a short sequence of same-size stills. Budget decoded memory as
width × height × 4 bytes per frame. Twelve 800 × 450 frames use about 17 MB.
Downsize or sample fewer frames for phones. If that loses the action, use
a simpler illustration. Bundle all frames locally. For one HTML file, use
data URLs and inline the [playback module](../scripts/playback.mjs) above
the call in the same module script, omitting the import. Serve the module example over HTTP.

Put the figure after the explanation inside the column. Give it just one
image. Use a final still that explains the result on its own and describe
the change in its alt text. Keep the poster available even if a sequence
file fails. Leave the track and its ancestors free of reveal transforms
and scrolling containers that would break sticky positioning.

```html
<figure class="latch">
  <img src="./open.webp" width="800" height="450"
       alt="The raised lever frees the latch from the catch.">
</figure>
<style>
  .latch img { display:block; width:100%; height:auto; object-fit:contain }
  .latch[data-playing] { height:200dvh }
  .latch[data-playing] img { position:sticky; top:20dvh; height:60dvh }
</style>
<script type="module">
  import { playback } from './playback.mjs'
  playback({
    track: document.querySelector('.latch'),
    sources: Array.from({length:12}, (_, i) => './latch-' + i + '.webp'),
    keys: [[0,0], [0.3,5], [0.55,5], [0.9,11], [1,11]]
  })
</script>
```

Each pair gives scroll progress and a frame index. Start at zero, increase
progress strictly to one, and end on the last frame. Here the reader can
study frame 5 from 30% through 55% of the travel. The last tenth holds
the result. Scrolling back retraces the same frames. The helper only adds
scroll travel after every frame decodes. Keep the page readable without it.

At phone and laptop widths, scroll both ways and jump directly into the
middle. Check the start, the hold, a moving interval and the end against
the source images. Resize while paused. Check the subject stays visible.
With reduced motion, scripts disabled or a broken intermediate image,
verify the final still appears without extra scroll space. The usual
time-based animation screenshots cannot prove these scroll positions.
