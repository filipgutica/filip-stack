// Each key is [fraction of scroll travel, zero-based frame]. Equal frames hold.
export function frameAt(progress, keys) {
  if (progress <= 0) return keys[0][1]
  for (let i = 1; i < keys.length; i++) {
    const [end, to] = keys[i]
    if (progress <= end) {
      const [start, from] = keys[i - 1]
      return Math.round(from + (to - from) * (progress - start) / (end - start))
    }
  }
  return keys.at(-1)[1]
}

// Enhance one short, bundled sequence. Leave the poster in place until ready.
export async function playback({ track, sources, keys }) {
  const poster = track.querySelector('img')
  const reduce = matchMedia('(prefers-reduced-motion: reduce)')
  if (reduce.matches || !CSS.supports('height', '100dvh')) return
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

  let pending = 0
  function draw() {
    pending = 0
    const { top, height } = track.getBoundingClientRect()
    const progress = -top / (height - innerHeight)
    const image = frames[frameAt(progress, keys)]
    if (track.firstElementChild !== image) track.replaceChildren(image)
  }
  function schedule() {
    if (!pending) pending = requestAnimationFrame(draw)
  }
  function sync() {
    track.toggleAttribute('data-playing', !reduce.matches)
    if (reduce.matches) {
      removeEventListener('scroll', schedule)
      removeEventListener('resize', schedule)
      cancelAnimationFrame(pending)
      pending = 0
      track.replaceChildren(poster)
    } else {
      addEventListener('scroll', schedule, { passive: true })
      addEventListener('resize', schedule)
      schedule()
    }
  }
  reduce.addEventListener('change', sync)
  sync()
}
