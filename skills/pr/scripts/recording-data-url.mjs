import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'

const maxGifBytes = 1024 * 1024
const filter = [
  "fps=8,scale='min(800,iw)':'min(600,ih)':force_original_aspect_ratio=decrease,split[frames][colors]",
  '[colors]palettegen[palette]',
  '[frames][palette]paletteuse=dither=bayer',
].join(';')

function main([input, ...extra]) {
  if (!input || extra.length) {
    throw new Error('Usage: node recording-data-url.mjs <local recording>')
  }

  const result = spawnSync('ffmpeg', [
    '-v', 'error', '-nostdin', '-t', '15', '-i', resolve(input),
    '-map', '0:v:0', '-an', '-filter_threads', '1', '-vf', filter,
    '-loop', '0', '-f', 'gif', 'pipe:1',
  ], { maxBuffer: maxGifBytes })

  if (result.error?.code === 'ENOBUFS') {
    throw new Error('Animation exceeds 1 MiB. Trim or crop the recording and retry.')
  }
  if (result.error?.code === 'ENOENT') {
    throw new Error('Install FFmpeg to convert a recording.')
  }
  if (result.status !== 0 || !result.stdout?.length) {
    const detail = result.stderr?.toString().trim() || result.error?.message || result.signal
    throw new Error(`FFmpeg could not convert the recording${detail ? `: ${detail}` : ''}`)
  }

  console.log(`data:image/gif;base64,${result.stdout.toString('base64')}`)
}

try {
  main(process.argv.slice(2))
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
