import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { dailyCallBudget, reserveCalls } from '../../evals/budget.mjs'

const now = Date.UTC(2026, 0, 2)
const day = 86_400_000
const window = { status: 'ok', usedPercent: 25, resetsAt: new Date(now + day).toISOString() }
const healthy = { status: 'ok', fetchedAt: new Date(now).toISOString(), windows: [window] }
const plan = [{ model: 'claude-opus-5-6', host: 'claude', calls: 10 }]
const setup = (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'eval-budget-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const settings = { directory, now, suite: 'autonomy', plan, usage: { claude: healthy } }
  return {
    settings,
    reserve: (options) => reserveCalls({ ...settings, ...options }),
    ledger: () => readFileSync(join(directory, 'eval-call-budget.jsonl'), 'utf8').trim().split('\n').map(JSON.parse),
  }
}

test('healthy runs exceed the old budget, refuse excess, refund and recover after 24 hours', (t) => {
  const { reserve } = setup(t)
  const run = (calls, options) => reserve({ plan: [{ ...plan[0], calls }], ...options })
  assert.equal(run(dailyCallBudget - 10).allowed, true)
  assert.equal(run(11, { required: true }).allowed, false)
  assert.deepEqual(run(10), { allowed: true, used: dailyCallBudget })
  assert.equal(run(1).allowed, false)
  const later = { ...healthy, fetchedAt: new Date(now + day).toISOString(), windows: [{ ...window, resetsAt: new Date(now + 2 * day).toISOString() }] }
  assert.deepEqual(run(5, { now: now + day, usage: { claude: later } }), { allowed: true, used: 5 })
  assert.throws(() => run(dailyCallBudget + 1), /smaller run/u)
})

test('missing, stale, future, invalid and exhausted windows all defer even required work', (t) => {
  const { reserve, ledger } = setup(t)
  for (const claude of [
    undefined, { status: 'no signal', reason: 'private detail' }, { ...healthy, windows: [] }, { ...healthy, windows: [null] },
    { ...healthy, fetchedAt: new Date(now - day / 4 - 1).toISOString() },
    { ...healthy, fetchedAt: new Date(now + 1).toISOString() },
    ...[{ resetsAt: healthy.fetchedAt }, { usedPercent: -1 }, { usedPercent: null }, { usedPercent: 90 }]
      .map((fields) => ({ ...healthy, windows: [window, { ...window, ...fields }] })),
  ]) {
    assert.equal(reserve({ usage: { claude }, required: true }).allowed, false)
  }
  assert.equal(JSON.stringify(ledger()).includes('private detail'), false)
  assert.equal(reserve().used, 10)
})

test('only applicable model windows matter and every selected provider must fit', (t) => {
  const { reserve } = setup(t)
  const exhausted = { ...window, usedPercent: 95 }
  const usage = { claude: { ...healthy, models: { 'Claude Fable': exhausted } } }
  assert.equal(reserve({ usage }).allowed, true)
  assert.equal(reserve({ usage, plan: [...plan, { model: 'gpt-6.3-astra', host: 'codex', calls: 1 }] }).allowed, false)
  for (const name of ['Opus', 'Opus-5.6', 'CLAUDE-OPUS-5-6']) {
    const claude = { ...healthy, models: { [name]: exhausted } }
    assert.equal(reserve({ usage: { claude }, required: true }).allowed, false)
  }
})

test('projected shortage prioritizes required checks with a separate provider limit', (t) => {
  const { reserve, ledger } = setup(t)
  const usage = { claude: { ...healthy, status: 'short', windows: [{ ...window, status: 'short', willLastToReset: false }] } }
  assert.equal(reserve({ plan: [{ ...plan[0], calls: 5_064 }] }).allowed, true)
  assert.equal(reserve({ usage }).allowed, false)
  assert.equal(reserve({ usage, required: true, plan: [{ ...plan[0], calls: 3000 }] }).allowed, true)
  assert.equal(reserve({ usage, required: true }).allowed, false)
  assert.equal(reserve().used, 8074)
  assert.equal(ledger()[0].providers[0].windows[0].usedPercent, 25)
})

test('concurrent processes cannot spend the same remaining capacity', async (t) => {
  const { settings, reserve } = setup(t)
  const path = new URL('../../evals/budget.mjs', import.meta.url).href
  const run = async () => {
    const args = { ...settings, plan: [{ ...plan[0], calls: dailyCallBudget / 2 + 1 }] }
    const code = `import {reserveCalls} from '${path}'; console.log(reserveCalls(${JSON.stringify(args)}).allowed)`
    return (await promisify(execFile)(process.execPath, ['--input-type=module', '-e', code])).stdout.trim()
  }
  assert.deepEqual((await Promise.all([run(), run()])).sort(), ['false', 'true'])
  assert.equal(reserve().used, dailyCallBudget / 2 + 11)
})

test('a fresh idle window and slight overpace remain usable when the reader reports ok', (t) => {
  const { reserve } = setup(t)
  for (const fields of [{ usedPercent: 0, resetsAt: null }, { usedPercent: 33, expectedPercent: 29, willLastToReset: false }]) {
    const usage = { claude: { ...healthy, windows: [{ ...window, ...fields }] } }
    assert.equal(reserve({ usage }).allowed, true)
  }
})

test('invalid ledger fields cannot disable either limit', (t) => {
  const { settings, reserve } = setup(t)
  for (const entry of [{}, { at: now, calls: '1' }, { at: now, calls: 1, providers: [{ host: 'claude', state: 'pressure' }] }]) {
    writeFileSync(join(settings.directory, 'eval-call-budget.jsonl'), JSON.stringify(entry) + '\n')
    assert.throws(() => reserve(), /Invalid eval ledger/u)
  }
})
