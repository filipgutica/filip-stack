import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fieldGuideScript } from './nightly-fixture.mjs'
import { repositoryRoot } from './plugin-paths.mjs'

// A first sync also sends the dotfile route's files from XDG_CONFIG_HOME. Every sync test and the
// CLIs it starts use an empty folder instead, so the user's own files never enter a test.
const emptyConfigHome = mkdtempSync(join(tmpdir(), 'field-guide-sync-config-'))
process.env.XDG_CONFIG_HOME = emptyConfigHome
process.on('exit', () => rmSync(emptyConfigHome, { recursive: true, force: true }))

/**
 * Creates an initialized guide in a scratch folder, removed after the test, and a CLI that runs in
 * it. With `guideDir: '.field-guide'` the folder is a home whose guide the lifecycle hook reads.
 */
export const scratchGuide = (t, { guideDir = 'guide', checkout } = {}) => {
  const root = mkdtempSync(join(tmpdir(), 'field-guide-sync-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const guideRoot = join(root, guideDir)
  const repoRoot = checkout ? checkout(root) : fileURLToPath(repositoryRoot)
  const env = { ...process.env, HOME: root, CODEX_HOME: undefined, CLAUDE_CONFIG_DIR: undefined }
  const cli = (...args) => {
    const result = spawnSync(process.execPath, [fieldGuideScript, ...args, '--repo-root', repoRoot, '--guide-root', guideRoot], { encoding: 'utf8', env })
    assert.equal(result.status, 0, result.stderr)
    return JSON.parse(result.stdout)
  }
  cli('init')
  return { root, guideRoot, repoRoot, cli, env }
}
