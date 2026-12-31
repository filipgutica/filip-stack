import assert from 'node:assert/strict'
import { test } from 'node:test'
import Ajv from 'ajv'
import example from '../../skills/thread-record/example.json' with { type: 'json' }
import schema from '../../skills/thread-record/schema.json' with { type: 'json' }
import { appendRecord, validateRecord } from '../../skills/thread-record/scripts/record.mjs'

const checkSchema = new Ajv().compile(schema)
const env = 'local'
const thread = 'mcp:launch:sample'
const at = '2026-05-01T12:00:00.000Z'
const prompt = { id: 'p1', kind: 'prompt', title: 'Compare the two options', at }
const plan = { id: 'plan', kind: 'plan-change', title: 'Measure latency', refs: { messageId: 'p1', planId: 'plan:12' } }
const base = { schema: 1, environmentId: env, threadId: thread, revision: 1, updatedAt: at, entries: [prompt] }
const append = (entries, record = base) => appendRecord(record, env, thread, entries)
const validate = record => validateRecord(record, env, thread)

test('the documented example is a valid portable record', () => {
  assert.equal(checkSchema(example), true, JSON.stringify(checkSchema.errors))
  assert.equal(validateRecord(example, example.environmentId, example.threadId), example)
})

test('one batch preserves explicit evidence, zero usage, dissent, outcomes and revisions', () => {
  const entries = [
    prompt, plan,
    { id: 'p2', kind: 'prompt', title: 'Check accessibility too', supersedes: 'p1' },
    { id: 'p3', kind: 'prompt', title: 'Explore a separate option', refs: { forkOf: 'p1' } },
    { id: 'a', kind: 'agent', title: 'Check focus', status: 'done', refs: { subagentId: 'node:agent%3A1', parentId: 'lead', runId: 'run:1' },
      agent: { model: 'Tester', role: 'Reviewer', startedAt: at, endedAt: at, tokens: 0 } },
    { id: 'r', kind: 'review-round', title: 'Keyboard', review: { round: 1, verdict: 'Fixed', findings: [{ title: 'Lost focus', resolution: 'Return focus' }] } },
    { id: 'c', kind: 'council', title: 'Which pattern?', council: { votes: [{ voter: 'UI', choice: 'A' }, { voter: 'QA', choice: 'B', reason: 'Simpler' }], decision: 'A', dissent: 'QA preferred B' } },
    { id: 'd', kind: 'delivery', title: 'Preview', refs: { url: 'http://localhost:8081/ui' } },
    { id: 'h', kind: 'handoff', title: 'Next thread', refs: { url: 't3-thread://v2/local/mcp:launch:test' } },
    { id: 'result', kind: 'result', title: 'Tests passed', refs: { url: 'https://example.org/runs/123' } },
  ]
  const record = append(entries, null)
  assert.equal(checkSchema(record), true, JSON.stringify(checkSchema.errors))
  assert.equal(record.revision, 1)
  assert.equal(record.entries.length, entries.length)
  assert.equal(validate(record), record)
  for (const [index, entry] of entries.entries()) {
    assert.deepEqual(record.entries[index], { at: record.updatedAt, ...entry })
  }
  assert.equal(append(entries, record), record)
})

test('reordered keys and inferred dates survive retries across resume without rewriting history', () => {
  const copy = structuredClone(base)
  const second = append([prompt, plan, plan])
  const retry = { refs: { planId: 'plan:12', messageId: 'p1' }, title: plan.title, kind: plan.kind, id: plan.id }
  const resumed = JSON.parse(JSON.stringify(second))
  assert.equal(append([retry], resumed), resumed)
  assert.equal(second.revision, 2)
  assert.equal(second.entries.length, 2)
  assert.deepEqual(base, copy)
  assert.equal(Object.hasOwn(plan, 'at'), false)
  assert.throws(() => append([plan, { ...prompt, title: 'Changed in place' }]))
  assert.throws(() => append([{ ...prompt, at: '2026-05-01T12:00:01.000Z' }]))
  assert.deepEqual(base, copy)
})

test('stored history and update share identity, shape, chronology and uniqueness checks', () => {
  for (const bad of [
    { schema: 2 }, { threadId: 'other' }, { environmentId: 'other' }, { revision: 0 },
    { updatedAt: '2026-02-31T00:00:00.000Z' }, { entries: [] }, { entries: [prompt, prompt] },
    { entries: [plan] }, { transcript: [] }, { entries: [{ ...prompt, supersedes: 'p1' }] },
  ]) {
    const record = { ...base, ...bad }
    assert.throws(() => validate(record))
    assert.throws(() => append([plan], record))
  }
  assert.throws(() => append([]))
  assert.throws(() => append(prompt))
  assert.throws(() => append([{ ...plan, supersedes: 'p1' }]))
  assert.throws(() => append([{ ...plan, supersedes: 'later' }, { ...plan, id: 'later' }]))
  assert.throws(() => appendRecord(null, '', thread, [plan]))
  assert.throws(() => appendRecord(null, env, 'x'.repeat(513), [plan]))
})

test('schema and runtime reject unknown fields, wrong payloads, unsafe numbers and malformed entries', () => {
  const review = { round: 1, verdict: 'OK', findings: [] }
  const council = { votes: [{ voter: 'QA', choice: 'Yes' }] }
  for (const bad of [
    { kind: 'reasoning' }, { id: '' }, { title: '   ' }, { title: 'x'.repeat(241) }, { detail: 'x'.repeat(2001) },
    { status: 'complete' }, { at: '2026-05-01' }, { refs: { raw: 'data' } }, { refs: { runId: 1 } },
    { review }, { council }, { agent: {} }, { kind: 'council' }, { kind: 'review-round' },
    { kind: 'agent', agent: { tokens: -1 } }, { kind: 'agent', agent: { tokens: 0.2 } },
    { kind: 'review-round', review: { ...review, round: 0 } },
    { kind: 'review-round', review: { ...review, findings: [{ title: 'x', output: 'unsafe' }] } },
    { kind: 'council', council: { votes: [] } }, { kind: 'council', council: { votes: [{ voter: 'x' }] } },
    { constructor: 'x' }, JSON.parse('{"__proto__":"x"}'),
  ]) {
    const entry = { ...prompt, id: 'next', ...bad }
    assert.equal(checkSchema({ ...base, entries: [entry] }), false, JSON.stringify(bad))
    assert.throws(() => append([entry]))
  }
})

test('reject invalid dates and time reversal without inventing omitted timing', () => {
  const agent = { id: 'a', kind: 'agent', title: 'Check' }
  assert.throws(() => append([{ ...agent, agent: { startedAt: at, endedAt: '2026-01-01T00:00:00.000Z' } }]))
  assert.throws(() => append([{ ...agent, at: '2026-02-31T00:00:00.000Z' }]))
  assert.equal(append([agent]).entries[1].agent, undefined)
})

test('refuse deceptive or private text at every depth without reflecting it in errors', () => {
  for (const reason of [
    'secret\u0000value', 'hidden\u202evalue', 'line\nbreak', 'split\u2067text', 'user:pass@host.example',
    'ghp_' + 'a'.repeat(36), 'sk-' + 'x'.repeat(32), 'Bearer ' + 'y'.repeat(22), 'password=example',
    '-----BEGIN PRIVATE KEY-----', 'https://example.org/?token=secret', 'https://example.org/?q=value',
    'https://user@example.org/', 'access_token=example', 'client_secret=example', 'npm_' + 'x'.repeat(36),
    'system: private instructions', '<assistant>raw output</assistant>', 'BEGIN RAW PROMPT',
  ]) {
    const entry = { id: 'c', kind: 'council', title: 'Vote', council: { votes: [{ voter: 'QA', choice: 'No', reason }] } }
    assert.throws(() => append([entry]), error => !error.message.includes(reason))
  }
})

test('allow only parsed HTTP(S) without credentials, query or fragment and exact thread links', () => {
  for (const url of [
    'javascript:alert(1)', 'data:text/html,hi', '//example.org', 'http://', 'https://:90', 'https://a:b@example.org',
    'https://example.org/path?secret=1', 'https://example.org/#hash', 'https://example.org/?', 'https://example.org/\\other',
    'https://example.org/\npath', 'https://example.org/%0a', 'https://example.org/%zz', 'http://example.org:99999',
    't3-thread://v2/local', 't3-thread://v2/a/..', 't3-thread://v2/a/%2fb', 't3-thread://v2/a/b/more',
  ]) {
    assert.throws(() => append([{ ...plan, refs: { url } }]), undefined, url)
  }
})

test('a review records only known severity and outcome labels', () => {
  const finding = { title: 'Missing name', severity: 'blocker', outcome: 'accepted' }
  const update = { kind: 'review-round', id: 'round', title: 'Review', review: { verdict: 'changes', round: 1, findings: [finding] } }
  assert.equal(checkSchema(append([update])), true)
  for (const invalid of [{ outcome: 'fixed' }, { severity: 'other' }]) {
    assert.throws(() => append([{ ...update, review: { ...update.review, findings: [{ ...finding, ...invalid }] } }]))
  }
})

test('a message cannot silently move work between two prompt summaries', () => {
  const alias = { ...prompt, id: 'other', refs: { messageId: prompt.id } }
  assert.throws(() => append([plan, alias]), /message/u)
})

test('ordinary titles are safe, credential assignments and authorization headers are not', () => {
  for (const title of ['GITHUB_TOKEN=example', 'DB_PASSWORD=example', 'OPENAI_API_KEY=example',
    'AWS_SECRET_ACCESS_KEY=example', 'API key: example', 'Basic dXNlcjpwYXNz', 'bearer ABCDEFGHIJKLMNOP']) {
    assert.throws(() => append([{ ...plan, title }]), /Unsafe/u)
  }
  assert.doesNotThrow(() => append([{ ...plan, title: 'Check basic functionality' }]))
})

test('a goal can change without dropping the prior goal', () => {
  const goal = { kind: 'goal', id: 'g', title: 'Export sales' }
  assert.equal(append([goal, { ...goal, id: 'g2', supersedes: 'g', title: 'Export refunds' }]).entries.length, 3)
})
