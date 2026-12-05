import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, posix } from 'node:path'
import { fileURLToPath } from 'node:url'
import { repositoryRoot } from './plugin-paths.mjs'

const scriptsPath = 'plugins/field-guide/skills/field-guide/scripts'
// Relative specifiers in static imports, re-exports, and import() calls.
const relativeImports = /(?:^(?:import|export|\})[^'"\n]*\bfrom\s*|^import\s*|\bimport\(\s*)['"](\.\/[^'"]+)['"]/gmu
const clis = new Map()

/**
 * Returns the path of the Field Guide CLI at a commit, copied once from Git history into a
 * temporary directory with every script it imports at that commit. CI checks out full history,
 * so released commits are present.
 */
export const cliAt = (commit) => {
  if (clis.has(commit)) return clis.get(commit)
  const directory = mkdtempSync(join(tmpdir(), 'field-guide-older-cli-'))
  const pending = ['field-guide.mjs']
  const copied = new Set()
  while (pending.length > 0) {
    const name = pending.pop()
    if (copied.has(name)) continue
    copied.add(name)
    const shown = spawnSync('git', ['show', `${commit}:${scriptsPath}/${name}`], { cwd: fileURLToPath(repositoryRoot) })
    assert.equal(shown.status, 0, `${name} at commit ${commit} is missing; run git fetch --unshallow`)
    writeFileSync(join(directory, name), shown.stdout)
    for (const [, specifier] of shown.stdout.toString('utf8').matchAll(relativeImports)) pending.push(posix.normalize(specifier))
  }
  clis.set(commit, join(directory, 'field-guide.mjs'))
  return clis.get(commit)
}
