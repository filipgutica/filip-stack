// Each key is [position, number], in position order. Equal neighbouring numbers hold. The number at
// any position depends only on that position, so scrolling back retraces the same numbers.
export function valueAt(position, keys) {
  if (position <= keys[0][0]) return keys[0][1]
  for (let i = 1; i < keys.length; i++) {
    const [end, to] = keys[i]
    if (position <= end) {
      const [start, from] = keys[i - 1]
      return from + (to - from) * (position - start) / (end - start)
    }
  }
  return keys.at(-1)[1]
}

// Each key is [fraction of scroll travel, zero-based frame].
export const frameAt = (progress, keys) => Math.round(valueAt(progress, keys))

// The next position on the way from shown to target after elapsed milliseconds. It never passes the
// target, and lands on it once the rest is too small to see.
export function glide({ shown, target, elapsed }) {
  const next = target + (shown - target) * Math.exp(-elapsed / 70)
  return Math.abs(next - target) < 0.001 ? target : next
}

// Call draw with the track's scroll progress, from 0 to 1, on each frame the reader scrolls. With
// smooth, that one progress glides to the scroll position over a few frames, so a wheel notch does
// not jump, and the track carries data-gliding until it arrives. While the still media query
// matches, call rest once instead. The page's CSS adds the scroll travel under [data-playing], so a
// page that is still, or runs no script, has none.
export function scrub({ track, draw, rest, smooth = false, still = '(prefers-reduced-motion: reduce)' }) {
  if (!CSS.supports('height', '100dvh')) return
  const query = matchMedia(still)
  let pending = 0
  let shown = null
  let last = 0
  function frame(now) {
    pending = 0
    const { top, height } = track.getBoundingClientRect()
    const target = Math.min(1, Math.max(0, -top / (height - innerHeight)))
    // After a pause, count one frame rather than the whole time the page stood still.
    const elapsed = track.hasAttribute('data-gliding') ? now - last : 16
    last = now
    shown = smooth && shown !== null ? glide({ shown, target, elapsed }) : target
    track.toggleAttribute('data-gliding', shown !== target)
    draw(shown)
    if (shown !== target) schedule()
  }
  function schedule() {
    if (!pending) pending = requestAnimationFrame(frame)
  }
  function sync() {
    track.toggleAttribute('data-playing', !query.matches)
    if (query.matches) {
      removeEventListener('scroll', schedule)
      removeEventListener('resize', schedule)
      cancelAnimationFrame(pending)
      pending = 0
      shown = null
      track.removeAttribute('data-gliding')
      rest()
    } else {
      addEventListener('scroll', schedule, { passive: true })
      addEventListener('resize', schedule)
      schedule()
    }
  }
  query.addEventListener('change', sync)
  sync()
}

// Enhance one short, bundled sequence. Leave the poster in place until ready.
export async function playback({ track, sources, keys }) {
  const poster = track.querySelector('img')
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || !CSS.supports('height', '100dvh')) return
  if (keys.length < 2 || keys.some(([, index]) => !sources[index])) {
    console.warn('Keeping the still because the sequence is incomplete')
    return
  }
  const frames = Array.from(sources, src => {
    const image = new Image()
    image.alt = poster.alt
    image.src = src
    return image
  })
  try {
    await Promise.all(frames.map(image => image.decode()))
  } catch (error) {
    console.warn('Keeping the still because a frame could not load', error)
    return
  }

  scrub({
    track,
    draw(progress) {
      const image = frames[frameAt(progress, keys)]
      if (track.firstElementChild !== image) track.replaceChildren(image)
    },
    rest: () => track.replaceChildren(poster),
  })
}
