import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { isDevelopmentOnlyPluginPath } from '../../scripts/plugin-payload-policy.mjs'

test('a Windows-style checkout preserves every plugin blob byte for byte', (t) => {
  const root = new URL('../../', import.meta.url)
  const checkout = mkdtempSync(join(tmpdir(), 'plugin-checkout-'))
  t.after(() => rmSync(checkout, { recursive: true, force: true }))

  const listing = execFileSync('git', ['ls-files', '-z', '--format=%(objectname)%x09%(path)', '--', 'plugins/'], {
    cwd: root, encoding: 'utf8',
  })
  const files = listing.split('\0').filter(Boolean).map(entry => entry.split('\t'))
  assert.ok(files.length > 0)
  const paths = files.map(([, path]) => path)
  execFileSync('git', ['-c', 'core.autocrlf=true', 'checkout-index', `--prefix=${checkout}/`, '-z', '--stdin'], {
    cwd: root, input: paths.join('\0') + '\0',
  })

  // Normal Git filters would turn CRLF back into LF and hide the mismatch.
  const hashes = execFileSync('git', ['hash-object', '--no-filters', '--stdin-paths'], {
    cwd: checkout, input: paths.join('\n'), encoding: 'utf8',
  })
  const actual = hashes.trim().split(/\r?\n/u)
  assert.deepEqual(paths.filter((_, i) => actual[i] !== files[i][0]), [])
})

test('runtime payload policy rejects development-only test assets', () => {
  const rejected = [
    'validate-contract.mjs',
    'skills/setup/scripts/validate-source-provenance-contract.mjs',
    'hooks/field-guide-lifecycle.test.mjs',
    'skills/example/example.spec.ts',
    'tests/example.mjs',
    'skills/example/test/fixture.json',
    'skills/example/__tests__/example.mjs',
    'skills/example/evaluations/scenarios.json',
  ]

  assert.deepEqual(rejected.filter((path) => !isDevelopmentOnlyPluginPath(path)), [])
})

test('runtime payload policy allows runtime guidance and utilities', () => {
  const allowed = [
    'skills/engineering/references/testing-and-debugging.md',
    'skills/engineering/references/verification-tools.md',
    'skills/planning/references/spec.md',
    'skills/walkthrough/references/presenter.md',
    'hooks/field-guide-lifecycle.mjs',
    'scripts/run-node.sh',
    'skills/field-guide/scripts/field-guide.mjs',
    'skills/field-guide/schemas/memory-v1.schema.json',
  ]

  assert.deepEqual(allowed.filter(isDevelopmentOnlyPluginPath), [])
})
