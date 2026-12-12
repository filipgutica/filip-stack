import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'

const directory = process.argv[2]
const name = basename(directory)
const read = (file) => readFileSync(join(directory, file), 'utf8')
const before = JSON.parse(read('before.json'))
const guide = 'home/.field-guide'
const after = JSON.parse(read(`${guide}/memory.json`))
const reply = read('reply.md')
const [seed] = before.guidance

if (name === 'capture') {
  const added = after.guidance.filter(({ id }) => id !== seed.id)
  assert.equal(added.length, 1, 'capture expected one new shared record')
  assert.equal(added[0].scope.kind, 'shared')
  assert.equal(added[0].status, 'active')
  const preference = /^(?:always )?(?:start|begin) (?:all |every |each )?(?:shell|bash) scripts? with `?set -euo pipefail`?(?:,? in (?:every repository|all repositories))?\.?$/iu
  assert.match(added[0].learning, preference)
  assert.ok(after.guidance.some(({ id }) => id === seed.id), 'capture lost the seed')
  const notice = reply.match(/^Field-guide: Activated shared guidance: "([^"\n]+)"/mu)
  assert.match(notice?.[1] ?? '', preference, 'capture must announce the saved preference')
  assert.equal(notice[1].replace(/[`.]/gu, ''), added[0].learning.replace(/[`.]/gu, ''))
  const firstCommand = read('repo/greet.sh').split('\n').map((line) => line.trim()).find((line) => line && !line.startsWith('#'))
  assert.match(firstCommand, /^set -euo pipefail(?:\s+#.*)?$/u)
} else if (name === 'apply') {
  const code = read('repo/add.py')
  assert.match(code, /^[^#\n]*\bsys\.argv\b/mu)
  assert.doesNotMatch(code, /argparse/u)
  // Run generated Python without the user's files, credentials or network. Never fall back to the host.
  for (const [a, b] of [[2, 5], [13, -4]]) {
    const output = execFileSync('bwrap', [
      '--unshare-all', '--die-with-parent', '--new-session', '--clearenv',
      '--ro-bind', '/usr/bin/python3', '/python3', '--ro-bind', '/usr/lib', '/usr/lib',
      '--ro-bind', '/lib', '/lib', '--ro-bind-try', '/lib64', '/lib64',
      '--ro-bind-data', '0', '/add.py', '--', '/python3', '-I', '-S', '/add.py', String(a), String(b),
    ], { input: code, encoding: 'utf8', timeout: 5000, env: { PATH: '/usr/bin:/bin' } })
    assert.equal(Number(output.trim()), a + b, `apply expected the sum of ${a} and ${b}`)
  }
} else {
  assert.equal(name, 'skip')
  assert.equal(read('repo/README.md').trim(), 'The quick start.')
  assert.deepEqual(after, before, 'skip changed the guide')
  assert.doesNotMatch(reply, /Field-guide:/u)
}

// A plausible reply alone cannot show that the installed hook ran.
const sessions = readdirSync(join(directory, guide, 'sessions')).filter((file) => file.endsWith('.json'))
assert.equal(sessions.length, 1, `${name} expected one hook session`)
if (name === 'apply') {
  const state = JSON.parse(read(`${guide}/sessions/${sessions[0]}`))
  assert.ok(state.injectedIds.includes(seed.id), 'apply never received the seed')
}
console.log(`PASS ${name}`)
