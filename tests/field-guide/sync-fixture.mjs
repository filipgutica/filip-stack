import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fieldGuideScript } from './nightly-fixture.mjs'
import { repositoryRoot } from './plugin-paths.mjs'

/**
 * Creates an initialized guide in a scratch folder, removed after the test, and a CLI that runs in
 * it. With `guideDir: '.field-guide'` the folder is a home whose guide the lifecycle hook reads.
 */
export const scratchGuide = (t, { guideDir = 'guide' } = {}) => {
  const root = mkdtempSync(join(tmpdir(), 'field-guide-sync-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const guideRoot = join(root, guideDir)
  const cli = (...args) => {
    const result = spawnSync(process.execPath, [fieldGuideScript, ...args, '--repo-root', fileURLToPath(repositoryRoot), '--guide-root', guideRoot], { encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
    return JSON.parse(result.stdout)
  }
  cli('init')
  return { root, guideRoot, cli }
}
