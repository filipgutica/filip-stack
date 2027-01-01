import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('../../skills/pr/scripts/recording-data-url.mjs', import.meta.url))
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0
if (process.env.CI) assert.ok(hasFfmpeg, 'FFmpeg must be installed for recording tests in CI')

test('recording exports changing frames as a self-contained GIF image', { skip: !hasFfmpeg }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pr-recording-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const clip = join(dir, 'screen capture.mp4')
  execFileSync('ffmpeg', [
    '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=20:duration=1',
    '-c:v', 'mpeg4', clip,
  ])

  const url = execFileSync(process.execPath, [script, clip], { encoding: 'utf8' }).trim()
  assert.match(url, /^data:image\/gif;base64,[A-Za-z0-9+/]+=*$/)
  const frames = execFileSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-f', 'framemd5', 'pipe:1'], {
    input: Buffer.from(url.split(',')[1], 'base64'),
    encoding: 'utf8',
  }).split('\n').filter((line) => /^\d/.test(line))
  assert.ok(new Set(frames.map((frame) => frame.split(',').at(-1))).size > 1)
})

test('conversion failure emits no partial image URL', { skip: !hasFfmpeg }, () => {
  const result = spawnSync(process.execPath, [script, '/nonexistent/capture.mp4'], { encoding: 'utf8' })
  assert.equal(result.status, 1)
  assert.equal(result.stdout, '')
  assert.match(result.stderr, /FFmpeg could not convert the recording/)
})

test('oversized animations fail without emitting a partial image URL', { skip: !hasFfmpeg }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pr-recording-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const clip = join(dir, 'noise.mp4')
  execFileSync('ffmpeg', [
    '-v', 'error', '-f', 'lavfi', '-i', 'nullsrc=size=640x360:rate=8:duration=2,noise=alls=100:allf=t+u',
    '-c:v', 'mpeg4', '-q:v', '2', clip,
  ])

  const result = spawnSync(process.execPath, [script, clip], { encoding: 'utf8' })
  assert.equal(result.status, 1)
  assert.equal(result.stdout, '')
  assert.match(result.stderr, /Animation exceeds 1 MiB/)
})
