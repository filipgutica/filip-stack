import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

const smoke = (t, command) => {
  const home = mkdtempSync(join(tmpdir(), 'guide-smoke-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  mkdirSync(join(home, '.claude'))
  writeFileSync(join(home, 'claude'), `#!/bin/sh\n${command}\n`, { mode: 0o700 })
  return spawnSync('docs/evidence/field-guide-e2e/run.sh', [join(home, 'cases')], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    env: { HOME: home, PATH: `${home}:${process.env.PATH}` },
  })
}

test('the smoke check propagates a failed Claude session', (t) => {
  const { status, stderr } = smoke(t, 'exit 17')
  assert.equal(status, 17, stderr)
  assert.match(stderr, /capture.*17/u)
})

test('a successful Claude exit and a notice cannot substitute for captured guidance', (t) => {
  const { status, stderr } = smoke(t, 'echo "Field-guide: saved"')
  assert.equal(status, 1)
  assert.match(stderr, /capture.*shared/u)
})
