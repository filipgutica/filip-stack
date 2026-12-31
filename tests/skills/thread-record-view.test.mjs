import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { render } from '../../skills/thread-record/scripts/view.mjs'

const example = JSON.parse(readFileSync(new URL('../../skills/thread-record/example.json', import.meta.url)))

test('offline history preserves the previous request, reviews, dissent and linked result', () => {
  const html = render(example)
  for (const value of ['Export the whole report', 'Keep only the visible', 'Revises', 'Round 1 · changes',
    'Filter before joining', 'Data prefers stable imports', 'https://example.org/reports/export', 'Saved', 'Developer', 'Reviewer']) {
    assert.ok(html.includes(value), value)
  }
  assert.doesNotMatch(html, /<script|<iframe|<img|\bLive\b/u)
})

test('escape every text and attribute boundary, including vote and review labels', () => {
  const copy = structuredClone(example)
  const attack = '"><img src=x onerror=alert(1)>'
  for (const entry of copy.entries) {
    entry.title = attack
    if (entry.review?.findings.length) entry.review.findings[0].title = attack
    if (entry.council) entry.council.votes[0].choice = attack
  }
  const html = render(copy)
  assert.doesNotMatch(html, /<img/u)
  assert.match(html, /&lt;img/u)
})

test('unmatched references stay separate and never attach to the latest prompt', () => {
  const copy = structuredClone(example)
  copy.entries.at(-1).refs.messageId = 'outside-current-page'
  assert.match(render(copy), /Other activity.*Visible columns match/su)
})

test('a saved run keeps prior status, timing and finding outcomes without claiming a live signal', () => {
  const copy = structuredClone(example)
  const finding = copy.entries.find(item => item.review).review.findings[0]
  Object.assign(finding, { severity: 'should', outcome: 'accepted' })
  copy.entries.find(item => item.id === 'all').status = 'running'
  copy.entries.push({ id: 'next', kind: 'agent', status: 'running', title: 'Recheck', at: copy.updatedAt })
  const html = render(copy)
  for (const value of ['running · revised', 'should · accepted', 'Saved', '4m', '2/3']) {
    assert.ok(html.includes(value), value)
  }
})

test('show the goal and active plan before history, retain order and omit cancelled work from progress', () => {
  const data = structuredClone(example)
  data.entries = data.entries.filter(item => ['export', 'all', 'visible', 'columns'].includes(item.id))
  data.entries.push(
    { kind: 'goal', title: 'Export the report', id: 'goal', at: data.updatedAt },
    { kind: 'plan-change', title: 'Old step', id: 'old', at: data.updatedAt, status: 'cancelled' },
    { kind: 'plan-change', title: 'Next step', id: 'future', at: data.updatedAt, status: 'queued' },
    { kind: 'plan-change', title: 'Check selection', id: 'recheck', at: data.updatedAt, status: 'running', supersedes: 'columns' },
  )
  const html = render(data)
  const header = html.split('</header>')[0]
  assert.match(header, /Export the report.*0 of 2 steps done.*Check selection.*Next step/su)
  assert.doesNotMatch(header, /Old step/u)
  assert.match(html, /Old step/u)
})
