#!/usr/bin/env node
// Entry point for `pnpm eval:<name>`. Runs evals/<name>.yaml with promptfoo, which
// compares the guidance at a base ref (the `base` prompt) with the working tree
// (the `working tree` prompt) through the local CLIProxyAPI, then applies the
// base-versus-working-tree gate to promptfoo's results. With --no-base, it runs only
// the working tree and every attempt must pass, which checks guidance on a new model.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'
import { parse as parseYaml } from 'yaml'
import { dailyCallBudget, readUsage, reserveCalls } from './budget.mjs'
import { formatTables, gate } from './gate.mjs'
import { delegationRulesTests } from './delegation-rules.mjs'
import { footerTests } from './footer.mjs'
import { handoffTests } from './handoff.mjs'
import { hostRulesTests } from './host-rules.mjs'
import { autonomyTests, delegationTests, renderGuidance } from './host-guidance.mjs'
import { routingChanges, routingSkills, routingTests } from './routing.mjs'
import { hillClimbTests, prepareHillClimb } from './hill-climb.mjs'
import { prepareRetrieval, retrievalTests } from './retrieval.mjs'
import { skillRulesTests } from './rules.mjs'
import { readSkillScenarios } from './skill-scenarios.mjs'
import { prepareRules, workflowRulesTests } from './workflow-rules.mjs'
import { prepare as prepareAnalyticsSetup, tests as analyticsSetupTests } from './analytics-setup.mjs'
import { codingStandardsTests } from './coding-standards.mjs'

const evalsDir = new URL('./', import.meta.url).pathname
const promptfoo = new URL('../node_modules/.bin/promptfoo', import.meta.url).pathname

// Renders the guidance it will send, so a bad base ref fails before any model call.
const prepareHostGuidance = ({ noBase }) => {
  if (!noBase) renderGuidance('base')
  renderGuidance('head')
}
const prepareRouting = ({ noBase }) => {
  if (noBase) return
  const { catalog, bodies } = routingChanges()
  console.log(`Against ${process.env.EVAL_BASE_REF}: skill catalog ${catalog ? 'changed' : 'unchanged'}; skill bodies changed: ${bodies.join(', ') || 'none'}`)
}
const hostGuidanceTitle = ({ id, label }) => `${label} guidance, ${id.replace('openai:chat:', '')}`
const modelTitle = ({ id }) => id.replace('openai:chat:', '')

// `skills` lists the names --skill accepts, for the tests that have per-skill scenarios.
const evals = {
  routing: { tests: () => routingTests({ reportSkipped: true }), prepare: prepareRouting, title: modelTitle, skills: routingSkills },
  delegation: { tests: delegationTests, prepare: prepareHostGuidance, title: hostGuidanceTitle },
  autonomy: { tests: autonomyTests, prepare: prepareHostGuidance, title: hostGuidanceTitle },
  footer: { tests: footerTests, prepare: prepareHostGuidance, title: hostGuidanceTitle },
  handoff: { tests: handoffTests, prepare: prepareHostGuidance, title: hostGuidanceTitle },
  'delegation-rules': { tests: delegationRulesTests, prepare: prepareHostGuidance, title: hostGuidanceTitle },
  'host-rules': { tests: hostRulesTests, prepare: prepareHostGuidance, title: hostGuidanceTitle },
  'workflow-rules': { tests: workflowRulesTests, prepare: prepareRules, title: modelTitle },
  'coding-standards': { tests: codingStandardsTests, prepare: prepareRules, title: modelTitle },
  'skill-rules': {
    tests: skillRulesTests,
    prepare: prepareRules,
    title: modelTitle,
    skills: () => new Set(readSkillScenarios().filter(({ rules }) => rules.length > 0).map(({ skill }) => skill)),
  },
  'hill-climb': { tests: hillClimbTests, prepare: prepareHillClimb, title: modelTitle },
  'analytics-setup': { tests: analyticsSetupTests, prepare: prepareAnalyticsSetup, title: modelTitle },
  retrieval: { tests: retrievalTests, prepare: prepareRetrieval, title: modelTitle },
}

const name = process.argv[2]
const usage = `Usage: pnpm eval:${name ?? '<name>'} [--base <ref|none> | --no-base] [--skill <name>] [--attempts <n>] [--model <id>]... [--api-key-file <path>] [--dry-run] [--required] [--wait] [--approved-proxy]`
const definition = evals[name]
if (!definition) throw new Error(`Unknown eval ${JSON.stringify(name)}; expected one of ${Object.keys(evals).join(', ')}`)
const { values: options } = parseArgs({
  args: process.argv.slice(3),
  options: {
    base: { type: 'string', default: 'origin/main' },
    attempts: { type: 'string', default: '3' },
    model: { type: 'string', multiple: true, default: [] },
    'api-key-file': { type: 'string' },
    'dry-run': { type: 'boolean', default: false },
    'no-base': { type: 'boolean', default: false },
    required: { type: 'boolean', default: false },
    wait: { type: 'boolean', default: false },
    'approved-proxy': { type: 'boolean', default: false },
    skill: { type: 'string' },
  },
})
const attempts = Number(options.attempts)
if (!Number.isInteger(attempts) || attempts < 1) throw new Error(`--attempts must be a positive integer\n${usage}`)

if (options.skill && !definition.skills) throw new Error(`--skill applies to ${Object.keys(evals).filter((key) => evals[key].skills).join(' and ')}\n${usage}`)
if (options.skill && !definition.skills().has(options.skill)) throw new Error(`No ${name} scenarios for skill ${JSON.stringify(options.skill)}`)
// A waiting runner must reload scenarios, provider filters and the base on
// every attempt. Only a pre-dispatch deferral (75) can repeat.
if (options.wait) {
  const args = process.argv.slice(1).filter((arg) => arg !== '--wait')
  for (;;) {
    const result = spawnSync(process.execPath, args, { stdio: 'inherit' })
    if (result.error) throw result.error
    if (result.status !== 75) process.exit(result.status ?? 1)
    console.error('Rechecking subscription capacity in 15 minutes.')
    await delay(15 * 60_000)
  }
}

// One skill's scenarios are its unit tests: they run without a base.
const noBase = options['no-base'] || Boolean(options.skill)

const config = join(evalsDir, `${name}.yaml`)
// The prompt functions and test generators read these, in this process and in promptfoo's.
process.env.EVAL_HOSTS = ''
process.env.EVAL_BASE_REF = options.base
process.env.EVAL_NO_BASE = noBase ? '1' : ''
process.env.EVAL_SKILL = options.skill ?? ''
// Provider overloads answer 5xx; retry them with exponential backoff (60 s, 120 s, ...) instead
// of recording an error the gate rejects. The environment can override either value.
const env = { PROMPTFOO_RETRY_5XX: 'true', PROMPTFOO_REQUEST_BACKOFF_MS: '60000', ...process.env, PROMPTFOO_DISABLE_TELEMETRY: '1', PROMPTFOO_DISABLE_UPDATE: '1' }
// Even "validate" opens promptfoo's database and rotates logs.
if (options['dry-run']) {
  const home = mkdtempSync(join(tmpdir(), 'promptfoo-dry-run-'))
  process.once('exit', () => rmSync(home, { recursive: true, force: true }))
  env.PROMPTFOO_CONFIG_DIR = home
}
const run = (args, extraEnv = {}) => {
  const result = spawnSync(promptfoo, args, { stdio: 'inherit', env: { ...env, ...extraEnv } })
  if (result.error) throw result.error
  return result.status
}

if (run(['validate', '-c', config]) !== 0) process.exit(1)
// Routing and rules read a missing file at the base ref as empty, so check the ref first.
// `--base none` compares with no guidance at all, which shows the scenarios a model already gets right unaided.
if (!noBase && options.base !== 'none') execFileSync('git', ['rev-parse', '--verify', '--quiet', `${options.base}^{commit}`], { stdio: 'ignore' })
const tests = definition.tests()
definition.prepare({ tests, noBase })

// --model narrows the providers in evals/providers.yaml; a model must be listed there.
const providers = parseYaml(readFileSync(join(evalsDir, 'providers.yaml'), 'utf8'))
  .map(({ id, label }) => ({ model: id.replace(/^openai:chat:/u, ''), host: label }))
const selected = new Set(options.model)
const unknown = [...selected].filter((model) => !providers.some((p) => p.model === model))
if (unknown.length > 0) throw new Error(`Add ${unknown.join(', ')} to evals/providers.yaml to evaluate it\n${usage}`)

const versions = noBase ? 1 : 2
const plan = providers.filter(({ model }) => !selected.size || selected.has(model)).map(({ model, host }) => {
  const count = tests.filter((test) => !test.providers || test.providers.includes(host)).length
  return { model, host, calls: count * attempts * versions }
}).filter((p) => p.calls)
const models = plan.map((p) => p.model)
const calls = plan.reduce((total, item) => total + item.calls, 0)
console.log(`${noBase ? 'No base' : `Base: ${options.base}`}; tests: ${tests.length}; attempts: ${attempts}; models: ${models.join(', ')}`)
console.log(`Planned calls: ${plan.map((p) => `${p.model}: ${p.calls}`).join(', ')}; total: ${calls}`)
if (calls === 0) {
  if (tests.length) throw new Error('No selected provider matches the tests.')
  console.log('No tests selected; nothing to run.')
  process.exit(0)
}
if (options['dry-run']) process.exit(0)

// The subscription proxy is the only automatic route. Never switch providers
// or buy additional capacity in response to a quota decision.
const localProxy = 'http://127.0.0.1:8317/v1'
const endpoint = env.CLIPROXY_BASE_URL ?? localProxy
const url = URL.canParse(endpoint) && new URL(endpoint)
if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Invalid proxy URL')
const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
if (!loopback && url.protocol !== 'https:') throw new Error('Invalid proxy URL: remote endpoints require HTTPS')
if (![localProxy, 'http://localhost:8317/v1'].includes(endpoint) && !options['approved-proxy']) {
  throw new Error('Ask before using a custom proxy. Use --approved-proxy only with explicit approval for that route and any charges.')
}
if (!loopback && !options['api-key-file'] && !env.CLIPROXY_API_KEY) throw new Error('Remote endpoints require an explicit proxy key')
env.CLIPROXY_BASE_URL = url.href

// The key lives in a file rather than a shell environment, so agent logs and shell snapshots
// never capture it.
const defaultKeyFile = join(homedir(), '.config', 'secrets', 'cliproxy-client-key')
const keyFile = options['api-key-file'] ?? (loopback && !env.CLIPROXY_API_KEY && existsSync(defaultKeyFile) ? defaultKeyFile : undefined)
if (keyFile) env.CLIPROXY_API_KEY = (await readFile(keyFile, 'utf8')).trim()
if (!env.CLIPROXY_API_KEY) throw new Error(`Put one of the CLIProxyAPI client api-keys in ${defaultKeyFile}, or pass --api-key-file`)

const budget = reserveCalls({ suite: name, plan, usage: readUsage(), required: options.required })
if (!budget.allowed) {
  console.error(`Deferred ${name}: ${budget.reasons.join('; ')}. No model calls. Continue independent work.`)
  process.exit(75)
}
console.log(`Reserved ${calls} planned calls. Rolling 24 hours: ${budget.used}/${dailyCallBudget}.`)

env.EVAL_HOSTS = plan.map((p) => p.host).join(',')
const outputDir = mkdtempSync(join(tmpdir(), `eval-${name}-`))
const output = join(outputDir, 'results.json')
const status = run([
  'eval', '-c', config, '--repeat', String(attempts), '--max-concurrency', '4',
  '--filter-providers', `^openai:chat:(${models.map((model) => model.replaceAll('.', '\\.')).join('|')})$`,
  '--no-cache', '--no-share', '--no-table', '--no-progress-bar', '--output', output,
  ...noBase ? ['--filter-prompts', '^working tree$'] : [],
  '--description', noBase ? `${name}: working tree${options.skill ? `, ${options.skill}` : ''}` : `${name}: ${options.base} vs working tree`,
], { PROMPTFOO_FAILED_TEST_EXIT_CODE: '0' })
if (status !== 0) process.exit(1)

// promptfoo fails a run when any output fails; base failures are expected, so the gate decides.
// The export repeats what promptfoo saved in its results store, so remove it once read.
const { evalId, results } = JSON.parse(await readFile(output, 'utf8'))
rmSync(outputDir, { recursive: true })
if (results.results.length !== calls) {
  throw new Error(`Expected ${calls} results, got ${results.results.length}. Inspect ${evalId} with pnpm eval:view and check host filters.`)
}
const { tables, regressions } = gate({ results: results.results, attempts, noBase })
console.log(`\n${formatTables({ tables, attempts, title: definition.title })}`)
console.log(`\nSaved as promptfoo eval ${evalId}. Open it with: pnpm eval:view`)
if (regressions > 0) {
  console.log(noBase
    ? `\n${regressions} scenario result(s) missed an attempt in the working tree.`
    : `\n${regressions} scenario result(s) regressed against ${options.base}, or did not gain where the new guidance should.`)
  process.exitCode = 1
}
