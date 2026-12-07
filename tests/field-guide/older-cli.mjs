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
 * Returns the path of a Field Guide script at a commit, copied once from Git history into a
 * temporary directory with every script it imports at that commit. CI checks out full history,
 * so released commits are present.
 */
export const scriptAt = ({ commit, name = 'field-guide.mjs' }) => {
  const key = `${commit}:${name}`
  if (clis.has(key)) return clis.get(key)
  const directory = mkdtempSync(join(tmpdir(), 'field-guide-older-cli-'))
  const pending = [name]
  const copied = new Set()
  while (pending.length > 0) {
    const next = pending.pop()
    if (copied.has(next)) continue
    copied.add(next)
    const shown = spawnSync('git', ['show', `${commit}:${scriptsPath}/${next}`], { cwd: fileURLToPath(repositoryRoot) })
    assert.equal(shown.status, 0, `${next} at commit ${commit} is missing; run git fetch --unshallow`)
    writeFileSync(join(directory, next), shown.stdout)
    for (const [, specifier] of shown.stdout.toString('utf8').matchAll(relativeImports)) pending.push(posix.normalize(specifier))
  }
  clis.set(key, join(directory, name))
  return clis.get(key)
}

/** The Field Guide CLI at a commit. */
export const cliAt = (commit) => scriptAt({ commit })
