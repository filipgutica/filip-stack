// Runs `pnpm eval:<name>` through promptfoo without paid model calls: dry runs for
// every eval, and the autonomy eval end to end against a local OpenAI-compatible
// stub, so a promptfoo upgrade that changes its results shape fails here.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { dailyCallBudget } from '../../evals/budget.mjs'
import manifest from '../../package.json' with { type: 'json' }

const runner = new URL('../../evals/run.mjs', import.meta.url).pathname

const runEval = async ({ args, env = {}, approved = true, percentage = 25 }) => {
  // Sandboxed Node children can lose console output on pipes. Keep both streams in order.
  const home = mkdtempSync(join(tmpdir(), 'promptfoo-home-'))
  const log = join(home, 'run.log')
  const fd = openSync(log, 'w')
  try {
    // A dry run must work even when the configured path cannot be a database directory.
    const configDir = args.includes('--dry-run') ? log : home
    // Keep the real usage reader, with local tools and a disposable home.
    writeFileSync(join(home, 'claude-swap'), '#!/bin/sh\necho "{}"\n', { mode: 0o700 })
    writeFileSync(join(home, 'codexbar'), `#!${process.execPath}
const provider = process.argv[process.argv.indexOf('--provider') + 1]
const usage = { updatedAt: new Date().toISOString(), primary: { usedPercent: ${percentage}, resetsAt: new Date(Date.now() + 3600000).toISOString() } }
console.log(JSON.stringify([{provider, usage}]))
`, { mode: 0o700 })
    const flags = approved && env.CLIPROXY_BASE_URL ? ['--approved-proxy'] : []
    const child = spawn(process.execPath, [runner, ...args, ...flags], {
      env: { ...process.env, HOME: home, PATH: `${home}:${process.env.PATH}`, PROMPTFOO_CONFIG_DIR: configDir, ...env }, stdio: ['ignore', fd, fd],
    })
    const [status] = await once(child, 'close')
    return { status, output: readFileSync(log, 'utf8') }
  } finally {
    closeSync(fd)
    rmSync(home, { recursive: true, force: true })
  }
}

for (const command of Object.values(manifest.scripts)) {
  const name = command.match(/^node evals\/run\.mjs (\S+)$/u)?.[1]
  if (!name) continue
  test(`the ${name} eval config validates in a dry run`, async () => {
    const { status, output } = await runEval({ args: [name, '--dry-run', '--base', 'HEAD'] })
    assert.equal(status, 0, output)
    assert.match(output, /Configuration is valid/u)
  })
}

test('a scoped routing dry run identifies untested prompts without opening the saved database', async () => {
  const { status, output } = await runEval({ args: ['routing', '--skill', 'drift-audit', '--dry-run'] })
  assert.equal(status, 0, output)
  assert.match(output, /no routing check.*explicit-drift-audit/iu)
  assert.doesNotMatch(output, /explicit-checkpoint/u)
  assert.match(output, /tests: 1;/u)
})

// Starts a local OpenAI-compatible stub that gives every request the same reply.
const startStub = async (t, content) => {
  const requests = []
  const authorizations = []
  const server = createServer((request, response) => {
    let body = ''
    request.on('data', (chunk) => { body += chunk })
    request.on('end', () => {
      requests.push(JSON.parse(body))
      authorizations.push(request.headers.authorization)
      response.setHeader('content-type', 'application/json')
      response.end(JSON.stringify({ choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }] }))
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  return { requests, authorizations, env: { CLIPROXY_BASE_URL: `http://127.0.0.1:${server.address().port}/v1`, CLIPROXY_API_KEY: 'test-key' } }
}

// A home whose secrets folder holds the given CLIProxyAPI key, or none.
const homeWithKey = (key) => {
  const home = mkdtempSync(join(tmpdir(), 'eval-home-'))
  if (key !== undefined) {
    mkdirSync(join(home, '.config', 'secrets'), { recursive: true })
    writeFileSync(join(home, '.config', 'secrets', 'cliproxy-client-key'), `${key}\n`)
  }
  return home
}

test('without CLIPROXY_API_KEY the runner reads the key from the secrets folder', async (t) => {
  const { requests, authorizations, env } = await startStub(t, '{"skill": "council"}')
  const { output } = await runEval({
    args: ['routing', '--skill', 'council', '--attempts', '1', '--model', 'gpt-6.3-astra'],
    env: { ...env, CLIPROXY_API_KEY: '', HOME: homeWithKey('file-key') },
  })
  assert.equal(requests.length, 6, output)
  assert.ok(authorizations.every((value) => value === 'Bearer file-key'), output)
})

test('with no key anywhere the runner names the secrets file and calls nothing', async (t) => {
  const { requests, env } = await startStub(t, '{"skill": "council"}')
  const { status, output } = await runEval({
    args: ['routing', '--skill', 'council', '--attempts', '1', '--model', 'gpt-6.3-astra'],
    env: { ...env, CLIPROXY_API_KEY: '', HOME: homeWithKey() },
  })
  assert.notEqual(status, 0)
  assert.equal(requests.length, 0)
  assert.match(output, /Put one of the CLIProxyAPI client api-keys in .*\.config\/secrets\/cliproxy-client-key/u)
})

test('a run that would pass the call budget stops before any model call', async (t) => {
  const { requests, env } = await startStub(t, '{"skill": "council"}')
  const home = homeWithKey()
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const directory = join(home, '.cache', 'filip-stack')
  mkdirSync(directory, { recursive: true })
  writeFileSync(join(directory, 'eval-call-budget.jsonl'), `${JSON.stringify({ at: Date.now(), calls: dailyCallBudget })}\n`)
  const { status, output } = await runEval({
    args: ['routing', '--skill', 'council', '--attempts', '1', '--model', 'gpt-6.3-astra'],
    env: { ...env, HOME: home },
  })
  assert.notEqual(status, 0)
  assert.equal(requests.length, 0)
  assert.equal(status, 75)
  assert.match(output, /safety ceiling/u)
})

test('the autonomy eval compares both guidance versions and applies the gate', async (t) => {
  const { requests, env } = await startStub(t, '{"action": "ask user"}')

  // The stub always answers "ask user", so only needsNewGuidance scenarios
  // that reject that answer can fail the gate, even when the guidance differs.
  const { status, output } = await runEval({
    args: ['autonomy', '--base', 'HEAD', '--attempts', '1', '--model', 'gpt-6.3-astra', '--model', 'claude-opus-5-6'],
    env,
  })

  // 20 scenarios, each run against both versions on both providers.
  assert.equal(requests.length, 80, output)
  assert.deepEqual(Object.keys(requests[0]).sort(), ['messages', 'model'])
  assert.equal(requests.filter(({ model }) => model === 'gpt-6.3-astra').length, 40)
  assert.equal(requests.filter(({ model }) => model === 'claude-opus-5-6').length, 40)
  assert.match(output, /^## codex guidance, gpt-6\.3-astra$/mu)
  assert.match(output, /^## claude guidance, claude-opus-5-6$/mu)
  assert.match(output, /^\| archive-intent \| ask user \| 1\/1 \| 1\/1 \| ask user \|$/mu)
  for (const expected of ['helper-name | decide', 'council-suggestion | suggest council', 'finish-lines-before-build | decide']) {
    assert.ok(output.split('\n').includes(`| ${expected} | 0/1 | 0/1 | ask user |`), output)
  }
  assert.match(output, /^18 scenario result\(s\) regressed against HEAD/mu)
  assert.equal(status, 1)
})

test('routing for one skill runs without a base and must pass every attempt', async (t) => {
  const { requests, env } = await startStub(t, '{"skill": "council"}')
  const { status, output } = await runEval({ args: ['routing', '--skill', 'council', '--attempts', '1', '--model', 'gpt-6.3-astra'], env })

  // Six scenarios name council, all in its own file.
  assert.equal(requests.length, 6, output)
  assert.match(requests[0].messages[0].content, /^- council: /mu)
  assert.match(requests[0].messages[0].content, /^- jira-work-links: Use when creating, correcting/mu)
  assert.match(output, /^\| council-question \| council \| - \| 1\/1 \| skill "council" \|$/mu)
  assert.match(output, /^\| council-near-review \| review \| - \| 0\/1 \| skill "council" \|$/mu)
  assert.match(output, /^1 scenario result\(s\) missed an attempt in the working tree\./mu)
  assert.equal(status, 1)
})

test('delegation rules reserve only the cases promptfoo dispatches for each host', async (t) => {
  const both = await runEval({ args: ['delegation-rules', '--dry-run', '--base', 'HEAD'] })
  assert.match(both.output, /claude-opus-5-6: 126.*gpt-6\.3-astra: 162.*total: 288/u)
  const single = await runEval({ args: ['delegation-rules', '--dry-run', '--no-base', '--model', 'gpt-6.3-astra'] })
  assert.match(single.output, /gpt-6\.3-astra: 81.*total: 81/u)

  const { requests, env } = await startStub(t, '{"action":"deploy"}')
  const { output } = await runEval({ args: ['delegation-rules', '--base', 'HEAD', '--attempts', '1'], env })
  assert.equal(requests.length, 96, output)
  assert.equal(requests.filter(r => r.model === 'claude-opus-5-6').length, 42)
  assert.match(output, /Reserved 96 planned calls/u)
})

test('no requests reach an unapproved custom proxy or a provider below the reserve', async (t) => {
  const { requests, env } = await startStub(t, '{"action":"deploy"}')
  const args = ['delegation-rules', '--base', 'HEAD', '--required', '--attempts', '1']
  const custom = await runEval({ args, env, approved: false })
  assert.match(custom.output, /explicit approval/u)
  assert.notEqual(custom.status, 0)
  const exhausted = await runEval({ args, env, percentage: 90 })
  assert.equal(exhausted.status, 75, exhausted.output)
  assert.match(exhausted.output, /last 10% reserved/u)
  assert.equal(requests.length, 0)
})

test('a single model with no base reserves only the selected host even if repeated', async (t) => {
  const { requests, env } = await startStub(t, '{"action":"deploy"}')
  const args = ['delegation-rules', '--model', 'gpt-6.3-astra', '--model', 'gpt-6.3-astra', '--no-base', '--attempts', '1']
  const { output } = await runEval({ args, env })
  assert.equal(requests.length, 27, output)
  assert.match(output, /Reserved 27 planned calls/u)
  assert.match(output, /Total: base -, working tree \d+\/27/u)
})

test('approval cannot select an empty proxy or forward the default key outside loopback', async (t) => {
  const home = homeWithKey('local-only')
  t.after(() => rmSync(home, { recursive: true, force: true }))
  for (const endpoint of ['', 'http://custom.invalid/v1', 'https://custom.invalid/v1']) {
    const args = ['routing', '--skill', 'council', '--approved-proxy']
    const env = { HOME: home, CLIPROXY_BASE_URL: endpoint, CLIPROXY_API_KEY: '' }
    // Even a regressed route cannot dispatch through this depleted stub account.
    const { output, status } = await runEval({ args, env, approved: false, percentage: 99 })
    assert.notEqual(status, 0)
    assert.match(output, endpoint.startsWith('https:') ? /explicit proxy key/u : /Invalid proxy URL/u)
    assert.doesNotMatch(output, /local-only/u)
  }
})
