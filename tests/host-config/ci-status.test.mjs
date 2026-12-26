import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const script = fileURLToPath(new URL('../../host-config/agents/scripts/ci-status.mjs', import.meta.url))
const sha = 'a'.repeat(40)
const run = {
  repository: { full_name: 'filipgutica/demo' }, id: 87, workflow_id: 32, head_sha: sha,
  status: 'completed', conclusion: 'success', name: 'untrusted title', logs_url: 'hidden',
}

// Intercept the one network boundary. The script gets no real credentials,
// Git configuration, GitHub CLI or working copy to discover.
const check = (args, { row = run, token, fail = false } = {}) => {
  const mock = `
    globalThis.fetch = async (url, options) => {
      process.stderr.write(JSON.stringify([String(url), options.method, options.redirect, Boolean(options.headers.Authorization)]) + '\\n')
      if (${fail}) throw new Error('private failure')
      return { ok: true, json: async () => ({ workflow_runs: [${JSON.stringify(row)}] }) }
    }
  `
  const result = spawnSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(mock)}`, script, ...args], {
    encoding: 'utf8', env: { GH_TOKEN: token, GH_HOST: 'elsewhere.invalid', PATH: '' },
  })
  assert.doesNotMatch(result.stdout + result.stderr, /untrusted|hidden|private|elsewhere|test-token/u)
  return result
}

test('status uses the fixed Actions endpoint and returns only bounded status fields', () => {
  for (const [args, token, suffix] of [[['demo'], undefined, ''], [['demo', sha], 'test-token', `&head_sha=${sha}`]]) {
    const result = check(args, { token })
    assert.equal(result.status, 0, result.stderr)
    assert.deepEqual(JSON.parse(result.stderr), [
      `https://api.github.com/repos/filipgutica/demo/actions/runs?per_page=10${suffix}`, 'GET', 'error', Boolean(token),
    ])
    assert.deepEqual(JSON.parse(result.stdout), [
      { id: 87, workflow_id: 32, head_sha: sha, status: 'completed', conclusion: 'success' },
    ])
  }
})

test('a matching prefix cannot smuggle another command, owner, endpoint or option through the reader', () => {
  for (const args of [
    [], ['other/demo'], ['..'], ['.'], ['--help'], ['demo?x'], ['demo\n'], ['demo%2F..'],
    ['https://example.org'], ['demo', 'HEAD'], ['demo', '--log'], ['demo', sha, '--artifact'],
    ['demo', sha, '-X', 'POST'], ['demo', sha, '&&', 'gh', 'run', 'rerun'],
  ]) {
    const result = check(args)
    assert.equal(result.status, 2, String(args))
    assert.equal(result.stdout, '')
    assert.match(result.stderr, /^Usage: [^\n]+\n$/u)
  }
})

test('foreign, stale, malformed and unavailable results disclose no payload and cannot report success', () => {
  for (const options of [
    { row: { ...run, repository: { full_name: 'other/demo' } } },
    { row: { ...run, head_sha: 'b'.repeat(40) } },
    { row: { ...run, status: 'untrusted title' } }, { row: { ...run, id: 'untrusted' } }, { fail: true },
  ]) {
    const result = check(['demo', sha], options)
    assert.equal(result.status, 1)
    assert.equal(result.stdout, '')
    assert.match(result.stderr, /unavailable/u)
  }
})
