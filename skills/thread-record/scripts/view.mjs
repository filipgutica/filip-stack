// The caller validates the entire record, including link schemes, before rendering.
// Native disclosures keep this file usable offline and under a no-script policy.
import { readFileSync } from 'node:fs'

const css = readFileSync(new URL('./view.css', import.meta.url), 'utf8')
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;')
const text = value => value ? `<p>${escape(value)}</p>` : ''
const labels = { goal: 'Goal', 'plan-change': 'Plan', 'review-round': 'Review', agent: 'Agent', council: 'Council',
  decision: 'Decision', result: 'Result', handoff: 'Handoff', delivery: 'Evidence', note: 'Note' }

const paths = { goal: 'M4 18V3h12l-3 4 3 4H4',
  'plan-change': 'M3 5h2m3 0h9M3 10h2m3 0h9M3 15h2m3 0h5',
  council: 'M3 16V9m7 7V3m7 13V6',
  agent: 'M6.5 6a3.5 3.5 0 1 1 7 0a3.5 3.5 0 1 1-7 0M3 17c0-7 14-7 14 0',
  'review-round': 'M3 4h14v10H9l-4 3v-3H3zM7 9l2 2 4-4',
  result: 'M3 10l5 5 9-10', done: 'M3 10l5 5 9-10',
  delivery: 'M4 16L16 4M6 4h10v10', handoff: 'M2 10h15m-5-5 5 5-5 5',
  decision: 'M10 2l8 8-8 8-8-8z', note: 'M4 3h12v14H4zM7 8h6m-6 4h4',
}
function icon(kind, label) {
  return `<svg role="img" aria-label="${label}" viewBox="0 0 20 20"><path d="${paths[kind]}"/></svg>`
}

function decision({ review, council }) {
  if (review) {
    return review.findings.map(item => `<p>${escape(item.title)}</p>` +
      text(item.resolution ? '↳ ' + item.resolution : 'No resolution recorded')).join('')
  }
  if (!council) return ''
  const choices = Array.from(Map.groupBy(council.votes, vote => vote.choice)).sort((a, b) => b[1].length - a[1].length)
  const total = council.votes.length
  const bars = choices.map(([choice, votes]) =>
    `<div class="vote"><b>${escape(choice)}</b><progress aria-label="${escape(choice)}" max="${total}" value="${votes.length}"></progress><small>${votes.length}/${total}</small></div>`).join('')
  return `<div class="votes">${bars}</div>` + text(council.decision) + text(council.dissent && 'Dissent · ' + council.dissent)
}

function relation(entry, byId) {
  const previous = entry.supersedes ?? entry.refs?.forkOf
  if (!previous) return ''
  const target = byId.get(previous)
  const label = entry.supersedes ? 'Revises' : 'Fork of'
  return target ? `<a class="prior" href="#item-${target.index}" aria-label="${label} ${escape(target.title)}">↰ ${label} ${time(target.at)}</a>` : text(label + ' ' + previous)
}

function duration({ startedAt, endedAt }) {
  if (!startedAt || !endedAt) return ''
  const seconds = Math.floor((Date.parse(endedAt) - Date.parse(startedAt)) / 1000)
  return seconds < 60 ? seconds + 's' : Math.floor(seconds / 60) + 'm' + (seconds % 60 ? ' ' + seconds % 60 + 's' : '')
}

const stamp = at => at.slice(0, 19).replace('T', ' ') + ' UTC'
const time = at => `<time datetime="${at}" title="${at}">${at.slice(11, 16)}</time>`

function sources(entries) {
  if (!entries.length) return ''
  const rows = entries.map(({ title, at, agent, refs, council, review }) => {
    const facts = [stamp(at), agent?.startedAt && 'Started ' + stamp(agent.startedAt), agent?.endedAt && 'Ended ' + stamp(agent.endedAt),
      refs?.runId && 'Run ' + refs.runId, refs?.planId && 'Plan ' + refs.planId, refs?.subagentId && 'Agent ' + refs.subagentId]
    const votes = council?.votes.map(vote => text([vote.voter, vote.choice, vote.reason].filter(Boolean).join(' · '))).join('')
    const findings = review?.findings.map(item => text([item.severity, item.outcome, item.title].filter(Boolean).join(' · '))).join('')
    return `<strong>${escape(title)}</strong>${text(facts.filter(Boolean).join(' · '))}${votes ?? ''}${findings ?? ''}`
  })
  return `<details class="sources"><summary>Details</summary>${rows.join('')}</details>`
}

function content(entry, byId) {
  const { agent, refs } = entry
  const info = agent && [agent.role, agent.model, duration(agent), agent.tokens != null && agent.tokens + ' tokens'].filter(Boolean).join(' · ')
  const link = refs?.url ? `<a rel="noreferrer noopener" href="${escape(refs.url)}">${escape(new URL(refs.url).hostname)} ↗</a>` : ''
  return relation(entry, byId) + text(info) + text(entry.detail) + decision(entry) + link
}

function summary(item, revised) {
  const state = revised ? 'revised' : item.status
  const status = revised && item.status ? item.status + ' · revised' : state
  const meta = state === 'done' ? icon('done', 'Done') : status
  const verdict = item.review && item.review.round + ' · ' + item.review.verdict
  return icon(item.kind, labels[item.kind]) + `<b>${escape(item.title)}</b>` +
    (verdict ? `<small aria-label="Round ${escape(verdict)}">${escape(verdict)}</small>` : '') +
    (meta ? `<span data-state="${state}">${meta}</span>` : '')
}

function activity(entries, byId, replaced) {
  const parents = new Map()
  for (const item of entries) {
    if (item.kind === 'agent' && !replaced.has(item.id)) parents.set(item.refs?.subagentId ?? item.id, item)
  }
  const children = Map.groupBy(entries, item => parents.get(item.refs?.parentId))
  const seen = new Set()
  function row(item, depth = 0) {
    if (seen.has(item)) return ''
    seen.add(item)
    const label = summary(item, replaced.has(item.id))
    const nested = depth < 12 ? children.get(item)?.map(child => row(child, depth + 1)).join('') : ''
    const body = content(item, byId) + (nested ?? '')
    return `<div class="event" id="item-${item.index}">` +
      (body ? `<details><summary>${label}</summary><div class="body">${body}</div></details>` : `<div class="row">${label}</div>`) + '</div>'
  }
  // An orphan, cycle or excessively deep chain must not hide work.
  return (children.get(undefined) ?? []).map(item => row(item)).join('') + entries.map(item => row(item)).join('')
}

// Status changes keep the position of the step they replace.
function overview(entries, replaced) {
  const order = new Map()
  for (const item of entries) order.set(item.id, order.get(item.supersedes) ?? item.index)
  const current = entries.filter(item => !replaced.has(item.id) && item.status !== 'cancelled')
  const goal = current.findLast(item => item.kind === 'goal')
  const steps = current.filter(item => item.kind === 'plan-change' && item.status)
    .sort((a, b) => order.get(a.id) - order.get(b.id))
  const complete = steps.filter(item => item.status === 'done').length
  const progress = steps.length ? `<div class="ring"><svg aria-hidden="true" viewBox="0 0 40 40"><circle cx="20" cy="20" r="17"/><circle cx="20" cy="20" r="17" pathLength="${steps.length}" stroke-dasharray="${complete} ${steps.length}"/></svg><small aria-label="${complete} of ${steps.length} steps done">${complete}/${steps.length}</small></div>` : ''
  const title = goal?.title ?? current.findLast(item => item.kind === 'prompt')?.title ?? 'Thread progress'
  const label = steps.length ? 'Plan' : 'Progress'
  const rows = steps.length ? steps : current.filter(item => item.status && item.kind !== 'goal')
  const milestones = rows.map((item, index) => {
    const marker = { done: icon('done', 'Done'), running: '●', blocked: '!', failed: '!' }[item.status] ?? index + 1
    const state = { running: 'Now', failed: 'Failed', blocked: 'Blocked' }[item.status] ?? ''
    const detail = item.detail ? `<small>${escape(item.detail)}</small>` : ''
    return `<a class="step" href="#item-${item.index}" data-state="${item.status}"><span class="node" aria-label="${item.status}">${marker}</span><b>${escape(item.title)}${detail}</b><small>${state}</small></a>`
  })
  const shown = new Set(rows)
  const result = current.findLast(item => item.kind === 'result')
  const highlights = current.filter(item => !shown.has(item) && item.kind !== 'goal' &&
    (item === result || ['failed', 'blocked', 'running'].includes(item.status)))
    .map(item => `<div class="line"><small>${item === result && (!item.status || item.status === 'done') ? 'Result' : item.status}</small><a href="#item-${item.index}">${escape(item.title)}</a></div>`).join('')
  const focus = rows.findIndex(item => ['running', 'failed', 'blocked', 'queued'].includes(item.status))
  const start = Math.max(0, Math.min(rows.length - 6, focus < 0 ? rows.length : focus - 2))
  const fold = list => list.length ? `<details class="more"><summary>${list.length} more</summary>${list.join('')}</details>` : ''
  const plan = fold(milestones.slice(0, start)) + milestones.slice(start, start + 6).join('') + fold(milestones.slice(start + 6))
  return `<div class="lead"><div><small>${label}</small><h1>${escape(title)}</h1></div>${progress}</div>${plan}${highlights}`
}

export function render(record) {
  const entries = record.entries.map((entry, index) => ({ ...entry, index }))
  const byId = new Map(entries.map(item => [item.id, item]))
  const replaced = new Set(entries.map(item => item.supersedes).filter(Boolean))
  const prompts = entries.filter(item => item.kind === 'prompt').sort((a, b) => a.at.localeCompare(b.at))
  const messages = new Map(prompts.map(item => [item.refs?.messageId ?? item.id, item]))
  const work = Map.groupBy(entries.filter(item => item.kind !== 'prompt' && (item.kind !== 'goal' || replaced.has(item.id) || item.refs?.messageId)), item => messages.get(item.refs?.messageId))
  const showLatest = !entries.some(item => item.kind === 'plan-change' && item.status && !replaced.has(item.id))
  const history = prompts.map(item => {
    const group = work.get(item) ?? []
    const detail = content(item, byId)
    return `<details class="prompt"${showLatest && item === prompts.at(-1) ? ' open' : ''}>
      <summary><strong>${escape(item.title)}</strong>${time(item.at)}</summary>
      <div class="path" id="item-${item.index}">${detail}${activity(group, byId, replaced)}${sources([item, ...group])}</div></details>`
  }).join('')
  const other = work.get(undefined)
  const remaining = other ? '<h2>Other activity · missing prompt context</h2>' + activity(other, byId, replaced) + sources(other) : ''
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer"><title>Prompt history</title><style>${css}</style></head>
<body><main><header>
${overview(entries, replaced)}</header><div class="history"><h2>Prompt history</h2><small title="${stamp(record.updatedAt)} · revision ${record.revision}">Saved ${record.updatedAt.slice(0, 10)} · ${time(record.updatedAt)} UTC</small></div>${history}${remaining}</main></body></html>`
}
