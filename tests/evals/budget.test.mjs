import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { dailyCallBudget, reserveCalls } from '../../evals/budget.mjs'

test('the call budget refuses a run that would pass it, refunds it, and frees calls after 24 hours', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'eval-budget-'))
  t.after(() => rmSync(directory, { recursive: true }))
  const now = Date.UTC(2026, 0, 2)
  const reserve = (options) => reserveCalls({ directory, now, ...options })

  assert.deepEqual(reserve({ calls: dailyCallBudget - 10 }), { allowed: true, used: dailyCallBudget - 10 })
  assert.deepEqual(reserve({ calls: 11 }), { allowed: false, used: dailyCallBudget - 10 })
  assert.deepEqual(reserve({ calls: 10 }), { allowed: true, used: dailyCallBudget })
  assert.equal(reserve({ calls: 1, overBudget: true }).allowed, true)
  assert.deepEqual(reserve({ calls: 5, now: now + 24 * 60 * 60 * 1000 }), { allowed: true, used: 5 })
})
