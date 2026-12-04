// The local dashboard: one self-contained HTML file, regenerated each run. It embeds the design
// system's token values, so it loads no font, script, or stylesheet from anywhere.
import { dateBefore, isoWeek, writeDurably } from './dream-state.mjs'
import { delegationWeeks } from './dream-delegates.mjs'
import { modelTokenTotals, sessionBlock } from './dream-sessions.mjs'

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/gu, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])

// Values from the design system's tokens.css (Graphite Indigo), light and dark.
const styles = `
:root{--color-project:#4b45d1;--color-bg:#f4f5f6;--color-surface:#e9ebed;--color-surface-raised:#fbfbfc;--color-border-subtle:#d3d8dd;--color-text:#101315;--color-muted:#50575e;--color-accent:var(--color-project);--color-success:#157249;--color-warning:#86532e;--shadow-surface:0 1px 2px rgb(16 24 40 / 6%),0 0 0 1px rgb(16 24 40 / 6%);
--font-ui:"Inter",-apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",system-ui,sans-serif;--font-mono:"JetBrains Mono",ui-monospace,"SF Mono",Menlo,Consolas,monospace;
--text-xs:.75rem;--text-sm:.8125rem;--text-md:.875rem;--text-xl:1.25rem;--text-2xl:1.5rem;--radius-panel:12px;--page-max:960px;color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{--color-bg:#0d1012;--color-surface:#13171a;--color-surface-raised:#181d21;--color-border-subtle:#262d33;--color-text:#e6e9eb;--color-muted:#9aa3ab;--color-accent:#a5a1ff;--color-success:#4cc38a;--color-warning:#e2a54b;--shadow-surface:0 0 0 1px rgb(255 255 255 / 6%)}}
*{box-sizing:border-box}
body{margin:0;background:var(--color-bg);color:var(--color-text);font:var(--text-md)/1.6 var(--font-ui);font-variant-numeric:tabular-nums}
main{max-width:var(--page-max);margin:0 auto;padding:2.5rem 1.5rem 4rem;display:grid;gap:3rem}
h1{font-size:var(--text-2xl);font-weight:600;margin:0}
h2{font-size:var(--text-xl);font-weight:600;margin:0 0 .75rem}
p{margin:0}
.muted{color:var(--color-muted);font-size:var(--text-sm)}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(10rem,1fr));gap:1rem}
.tile{background:var(--color-surface-raised);border:1px solid transparent;border-radius:var(--radius-panel);box-shadow:var(--shadow-surface);padding:1rem}
.tile b{display:block;font-size:var(--text-2xl);font-weight:600}
.charts{display:grid;grid-template-columns:repeat(auto-fit,minmax(18rem,1fr));gap:1.5rem}
figure{margin:0;background:var(--color-surface-raised);border:1px solid transparent;border-radius:var(--radius-panel);box-shadow:var(--shadow-surface);padding:1rem}
figcaption{font-weight:600;margin-bottom:.5rem}
svg{display:block;width:100%;height:auto;overflow:visible}
.axis{stroke:var(--color-border-subtle)}
.plot{display:grid;grid-template-columns:auto 1fr;column-gap:.5rem}
.y,.x{color:var(--color-muted);font-size:var(--text-xs);line-height:1}
.y{display:flex;flex-direction:column;justify-content:space-between;text-align:right}
.x{grid-column:2;display:flex;justify-content:space-between;margin-top:.375rem}
.legend{display:flex;flex-wrap:wrap;gap:.25rem 1rem;margin:.75rem 0 0;padding:0;list-style:none;font-size:var(--text-sm)}
.swatch{display:inline-block;width:1rem;border-top:2px solid var(--color-accent);vertical-align:middle;margin-right:.375rem}
.swatch.audit{border-top:2px dashed var(--color-muted)}
.swatch.second{border-color:var(--color-success)}
.swatch.third{border-color:var(--color-warning)}
.single{font-size:var(--text-xl);font-weight:600}
.line{fill:none;stroke:var(--color-accent);stroke-width:2}
.line.audit{stroke:var(--color-muted);stroke-dasharray:4 3}
.line.second{stroke:var(--color-success)}
.line.third{stroke:var(--color-warning)}
.dot{fill:var(--color-accent)}
.dot.audit{fill:var(--color-muted)}
.dot.second{fill:var(--color-success)}
.dot.third{fill:var(--color-warning)}
.key{color:var(--color-muted);font-size:var(--text-sm);margin-top:.5rem}
.table{overflow-x:auto}
.table:focus-visible{outline:2px solid var(--color-accent);outline-offset:2px}
.session-facts{min-width:0;display:grid;gap:1.25rem}
.session-facts h2{margin-bottom:.375rem}
.session-facts>section{min-width:0}
.session-facts .table[tabindex] table{min-width:33rem}
.bar{fill:var(--color-accent)}
.bar.second{fill:var(--color-success)}
.bars{height:7rem}
table{width:100%;border-collapse:collapse;font-size:var(--text-sm)}
th,td{text-align:left;padding:.375rem .5rem;border-bottom:1px solid var(--color-border-subtle);vertical-align:top}
th{color:var(--color-muted);font-weight:500}
td.n,th.n{text-align:right}
ul{margin:0;padding-left:1.25rem}
@media (max-width:640px){main{padding:1.5rem 1rem 3rem;gap:2rem}th,td{padding:.375rem .25rem}}
`

const chartWidth = 320
const chartHeight = 120
const pad = 6

const finite = (value) => typeof value === 'number' && Number.isFinite(value)

/** A number with thousands separators and at most two decimals, or a dash. */
const formatNumber = (value) => (finite(value) ? value.toLocaleString('en-US', { maximumFractionDigits: 2 }) : '–')

const formatValue = ({ value, percent }) => (percent ? `${formatNumber(Math.round(value))}%` : formatNumber(value))

// "2026-W49" becomes "W49"; a day label is already short.
const shortLabel = (label) => String(label).replace(/^\d{4}-(W\d+)$/u, '$1')

const lastPoint = ({ labels, values }) => {
  const index = values.findLastIndex(finite)
  return index < 0 ? null : { value: values[index], label: shortLabel(labels[index]) }
}

// Each series's colour and latest value, so no prose has to name the colours.
const legend = ({ labels, series, percent }) => `<ul class="legend">${series.map(({ label, values, className }) => {
  const last = lastPoint({ labels, values })
  return `<li><span class="swatch ${className}"></span>${escapeHtml(label)}${last ? ` ${escapeHtml(formatValue({ value: last.value, percent }))}` : ''}</li>`
}).join('')}</ul>`

// With fewer than two points in every series a line says nothing, so each value is written out.
const singleValues = ({ labels, series, percent }) => series.map(({ label, values }) => ({ label, last: lastPoint({ labels, values }) }))
  .filter(({ last }) => last)
  .map(({ label, last }) => `<p><span class="single">${escapeHtml(formatValue({ value: last.value, percent }))}</span> <span class="muted">${escapeHtml(series.length > 1 ? `${label}, ` : '')}${/^W\d/u.test(last.label) ? 'in' : 'on'} ${escapeHtml(last.label)}</span></p>`)
  .join('')

// The plotted lines. Text stays outside the SVG, so it renders at the page's text sizes.
const plotLines = ({ labels, series, max }) => {
  const x = (index) => pad + ((chartWidth - 2 * pad) * index) / Math.max(1, labels.length - 1)
  const y = (value) => pad + (chartHeight - 2 * pad) * (1 - value / max)
  return series.map(({ values: list, className }) => {
    const parts = list.map((value, index) => (finite(value) ? `${x(index).toFixed(1)},${y(value).toFixed(1)}` : null))
    const d = parts.reduce((path, point, index) => (point ? `${path}${index === 0 || !parts[index - 1] ? 'M' : 'L'}${point}` : path), '')
    // A dot on each point, so a week with no neighbour still shows.
    const dots = list.map((value, index) => (finite(value) ? `<circle class="dot ${className}" cx="${x(index).toFixed(1)}" cy="${y(value).toFixed(1)}" r="2.5"/>` : '')).join('')
    return `<path class="line ${className}" d="${d}"/>${dots}`
  }).join('') + `<line class="axis" x1="${pad}" x2="${chartWidth - pad}" y1="${y(0)}" y2="${y(0)}"/>`
}

/**
 * A line chart on shared x labels with a legend. Each series is { label, values, className }; null
 * values leave a gap. `percent` plots a 0-1 share on a 0-100% scale.
 */
const lineChart = ({ labels, series: input, percent = false }) => {
  const series = percent ? input.map((entry) => ({ ...entry, values: entry.values.map((value) => (finite(value) ? value * 100 : value)) })) : input
  const values = series.flatMap(({ values: list }) => list.filter(finite))
  if (values.length === 0) return '<p class="muted">No data yet.</p>'
  if (series.every(({ values: list }) => list.filter(finite).length < 2)) return singleValues({ labels, series, percent })
  const max = percent ? 100 : Math.max(...values, 1)
  return `<div class="plot"><div class="y" aria-hidden="true"><span>${escapeHtml(formatValue({ value: max, percent }))}</span><span>${percent ? '0%' : '0'}</span></div>`
    + `<svg viewBox="0 0 ${chartWidth} ${chartHeight}" role="img" aria-label="${escapeHtml(series.map(({ label }) => label).join(', '))}">${plotLines({ labels, series, max })}</svg>`
    + `<div class="x" aria-hidden="true"><span>${escapeHtml(shortLabel(labels[0]))}</span><span>${escapeHtml(shortLabel(labels.at(-1)))}</span></div></div>`
    + legend({ labels, series, percent })
}

const figure = ({ title, chart, key }) => `<figure><figcaption>${escapeHtml(title)}</figcaption>${chart}${key ? `<p class="key">${escapeHtml(key)}</p>` : ''}</figure>`

const latestByDate = (rows) => [...new Map(rows.map((row) => [row.date, row])).values()].sort((a, b) => a.date.localeCompare(b.date))

const weeksBack = ({ today, count }) => Array.from({ length: count }, (_, index) => isoWeek(dateBefore({ date: today, days: 7 * (count - 1 - index) })))

const sum = (rows, pick) => rows.reduce((total, row) => total + (pick(row) ?? 0), 0)

// Only scored prompts can count as corrections, so they are the rate's base; coverage says how
// many eligible prompts that is.
const weekRate = (rows) => {
  const scored = sum(rows, (row) => row.scored_prompts)
  return scored ? Number(((100 * sum(rows, (row) => row.target_theme_corrections)) / scored).toFixed(2)) : null
}

const weekCoverage = (rows) => {
  const eligible = sum(rows, (row) => row.eligible_prompts)
  return eligible ? Math.round((100 * sum(rows, (row) => row.scored_prompts)) / eligible) : null
}

const auditRate = (row) => (row && row.user_prompts ? Number(((100 * (row.durable ?? 0)) / row.user_prompts).toFixed(2)) : null)

/** A week is complete with 7 days of rows, at least 150 eligible prompts, and at least 90% of them scored. */
const completeWeek = (rows) => {
  const eligible = sum(rows, (row) => row.eligible_prompts)
  return rows.length >= 7 && eligible >= 150 && sum(rows, (row) => row.scored_prompts) >= 0.9 * eligible
}

// Every tile shows the latest week that has data and names it; the current week is "so far".
const weekTitle = ({ week, today }) => (week ? `${shortLabel(week)}${week === isoWeek(today) ? ' so far' : ''}` : 'no data yet')

// The median Claude session in the bucket with the most sessions, weighting each night's median by its sessions.
const hookCharsOf = (rows) => {
  const entries = rows.flatMap((row) => row.hook_chars ?? []).filter(({ host, median }) => host === 'claude' && finite(median))
  const buckets = Object.entries(Object.groupBy(entries, ({ bucket }) => bucket))
    .map(([bucket, list]) => ({ bucket, sessions: sum(list, (entry) => entry.sessions), values: list.flatMap(({ median, sessions }) => Array(sessions).fill(median)).sort((a, b) => a - b) }))
    .sort((a, b) => b.sessions - a.sessions)
  const [top] = buckets
  return top ? { value: top.values[Math.floor((top.values.length - 1) / 2)], note: `median of ${formatNumber(top.sessions)} Claude ${top.sessions === 1 ? 'session' : 'sessions'} with ${top.bucket} prompts` } : null
}

const tiles = ({ weekly, review, ledger, today }) => {
  const week = weekly.findLast(({ rows }) => rows.length > 0)
  const rows = week?.rows ?? []
  const base = sum(rows, (row) => row.capture_base)
  const hook = hookCharsOf(rows)
  const sol = (review?.weeks ?? []).findLast((entry) => entry.sol_loop_runs > 0)
  const name = weekTitle({ week: week?.week, today })
  const delegation = delegationWeeks(ledger).findLast(({ work }) => work > 0)
  const items = [
    { label: `Target-theme corrections, ${name}`, value: week ? formatNumber(week.target) : '–', note: finite(week?.rate) ? `${formatNumber(week.rate)} per 100 scored prompts (${week.coverage}% scored)` : '' },
    { label: `Capture share, ${name}`, value: base ? `${Math.round((100 * sum(rows, (row) => row.captured)) / base)}%` : '–', note: 'durable corrections captured within a day' },
    { label: `Hook characters per session, all events, ${name}`, value: formatNumber(hook?.value), note: hook?.note ?? '' },
    { label: `Sol rounds per run, ${weekTitle({ week: sol?.week, today })}`, value: formatNumber(sol?.rounds_per_run.mean), note: sol ? `${formatNumber(sol.sol_loop_runs)} runs` : '' },
    { label: `Work delegates with no follow-up, ${weekTitle({ week: delegation?.week, today })}`, value: delegation ? `${Math.round(100 * delegation.shareNoFollowUp)}%` : '–', note: delegation ? `of ${formatNumber(delegation.work)} work delegates` : '' },
  ]
  return `<section class="tiles" aria-label="Done numbers">${items.map(({ label, value, note }) => `<div class="tile"><span class="muted">${escapeHtml(label)}</span><b>${escapeHtml(value)}</b>${note ? `<span class="muted">${escapeHtml(note)}</span>` : ''}</div>`).join('')}</section>`
}

const weeklyRows = ({ metrics, weeks }) => weeks.map((week) => {
  const rows = latestByDate(metrics.filter((row) => row.instrument === 'nightly' && row.week === week))
  return { week, rows, target: sum(rows, (row) => row.target_theme_corrections), rate: weekRate(rows), coverage: weekCoverage(rows), complete: completeWeek(rows) }
})

const auditByWeek = ({ metrics, weeks }) => {
  const audit = metrics.filter((row) => row.instrument === 'audit')
  const machines = [...new Set(audit.map(({ machine }) => machine))]
  return machines.map((machine, index) => ({
    label: `audit: ${machine}`,
    className: 'audit',
    values: weeks.map((week) => auditRate(audit.find((row) => row.machine === machine && row.week === week))),
    index,
  }))
}

const reviewCharts = ({ review, weeks }) => {
  const byWeek = new Map((review?.weeks ?? []).map((entry) => [entry.week, entry]))
  const escaped = new Map((review?.escaped?.weeks ?? []).map((entry) => [entry.week, entry]))
  const yieldSeries = ['1', '2', '3+'].map((bucket, index) => ({ label: `round ${bucket}`, className: ['', 'second', 'third'][index], values: weeks.map((week) => byWeek.get(week)?.yield.rounds[bucket].perRound ?? null) }))
  return [
    figure({ title: 'New blocker and should findings per round', chart: lineChart({ labels: weeks, series: yieldSeries }) }),
    figure({ title: 'Escaped fixes per week', chart: lineChart({ labels: weeks, series: [{ label: 'escaped fixes', className: '', values: weeks.map((week) => escaped.get(week)?.escapedFixes ?? null) }, { label: 'reviewed PRs', className: 'audit', values: weeks.map((week) => escaped.get(week)?.reviewedPrs ?? null) }] }), key: review?.escaped?.status === 'measured' ? 'Fix PRs merged within 7 days that touch a reviewed PR\'s files.' : 'Not measured: gh was unavailable.' }),
    figure({ title: 'Round-1 findings an author could prevent', chart: lineChart({ labels: weeks, percent: true, series: [{ label: 'share', className: '', values: weeks.map((week) => byWeek.get(week)?.yield.round1PreventableShare ?? null) }] }), key: 'Docs drift, unsupported PR claims, viewport and accessibility, tests that pass without the fix.' }),
    figure({ title: 'Sol rounds per run', chart: lineChart({ labels: weeks, series: [{ label: 'rounds per run', className: '', values: weeks.map((week) => byWeek.get(week)?.rounds_per_run.mean ?? null) }] }) }),
  ]
}

const delegationCharts = ({ ledger, weeks }) => {
  const byWeek = new Map(delegationWeeks(ledger).map((entry) => [entry.week, entry]))
  const of = (field) => weeks.map((week) => byWeek.get(week)?.[field] ?? null)
  return [
    figure({ title: 'Follow-ups per work delegate', chart: lineChart({ labels: weeks, series: [{ label: 'follow-ups', className: '', values: of('followUpsPerWork') }] }), key: 'Review delegates are left out: they get no follow-up by rule.' }),
    figure({ title: 'Work delegates with no follow-up', chart: lineChart({ labels: weeks, percent: true, series: [{ label: 'share', className: '', values: of('shareNoFollowUp') }] }) }),
    figure({ title: 'Cancels and restarts', chart: lineChart({ labels: weeks, series: [{ label: 'cancelled', className: '', values: of('cancelled') }, { label: 'restarts', className: 'second', values: of('restarts') }] }), key: 'A restart is a proxy: a work delegate whose role and title repeat an earlier one in its session.' }),
  ]
}

const table = ({ caption, head, rows, scrollLabel }) => (rows.length === 0
  ? `<section><h2>${escapeHtml(caption)}</h2><p class="muted">None.</p></section>`
  : `<section><h2>${escapeHtml(caption)}</h2><div class="table"${scrollLabel ? ` role="region" aria-label="${escapeHtml(scrollLabel)}" tabindex="0"` : ''}><table><thead><tr>${head.map(({ label, numeric }) => `<th${numeric ? ' class="n"' : ''}>${escapeHtml(label)}</th>`).join('')}</tr></thead><tbody>${rows.map((cells) => `<tr>${cells.map((cell, index) => `<td${head[index].numeric ? ' class="n"' : ''}>${escapeHtml(finite(cell) ? formatNumber(cell) : cell)}</td>`).join('')}</tr>`).join('')}</tbody></table></div></section>`)

const stackedTokens = ({ labels, values }) => {
  const max = Math.max(1, ...values.filter(Boolean).map(({ main, child }) => main + child))
  const scale = (count) => (chartHeight - 2 * pad) * count / max
  const width = (chartWidth - 2 * pad) / values.length
  const bars = values.map((value, index) => {
    if (!value) return ''
    const { main, child } = value
    const x = pad + (index + 0.2) * width
    const bar = (count, base, className) => `<rect class="bar ${className}" x="${x}" y="${chartHeight - pad - scale(count + base)}" width="${width * 0.6}" height="${scale(count)}"/>`
    return `<g><title>${labels[index]}: ${formatNumber(main)} main, ${formatNumber(child)} delegate</title>${bar(main, 0, '')}${bar(child, main, 'second')}</g>`
  }).join('')
  const series = [{ label: 'Main', className: '', values: values.map((entry) => entry?.main) }, { label: 'Delegate', className: 'second', values: values.map((entry) => entry?.child) }]
  const summary = values.flatMap((value, index) => value
    ? [`${labels[index]}: ${formatNumber(value.main)} main, ${formatNumber(value.child)} delegate`]
    : []).join('. ')
  return `<div class="plot"><div class="y" aria-hidden="true"><span>${formatNumber(max)}</span><span>0</span></div>`
    + `<svg class="bars" viewBox="0 0 ${chartWidth} ${chartHeight}" preserveAspectRatio="none" role="img" aria-label="${escapeHtml(summary)}">${bars}</svg>`
    + `<div class="x" aria-hidden="true"><span>${shortLabel(labels[0])}</span>${labels.length > 1 ? `<span>${shortLabel(labels.at(-1))}</span>` : ''}</div></div>`
    + legend({ labels, series })
}

const tokensByModel = (weekly) => {
  const byModel = new Map()
  for (const { week, rows } of weekly) {
    for (const row of rows) {
      for (const { model, ...tokens } of modelTokenTotals(row.sessions)) {
        if (!byModel.has(model)) byModel.set(model, new Map())
        const weeks = byModel.get(model)
        const prior = weeks.get(week)
        const total = Object.fromEntries(Object.entries(tokens).map(([key, value]) => [key, value + (prior?.[key] ?? 0)]))
        weeks.set(week, total)
      }
    }
  }
  return [...byModel].sort(([a], [b]) => a.localeCompare(b))
}

const modelLabel = (model) => model === 'unknown' ? 'Unknown model' : model

const tokenCharts = ({ weekly, byModel }) => {
  const first = weekly.findIndex(({ rows }) => rows.some(({ sessions }) => sessions))
  const labels = weekly.slice(first).map(({ week }) => week)
  return byModel.map(([model, weeks]) => figure({
    title: modelLabel(model),
    chart: stackedTokens({ labels, values: labels.map((week) => weeks.get(week)) }),
    key: `Latest measured week ${shortLabel([...weeks.keys()].at(-1))}`,
  }))
}

const cacheExcludedTable = (byModel) => table({
  caption: 'Tokens excluding cache reads',
  head: ['Model', 'Week', 'Main', 'Delegate'].map((label, index) => ({ label, numeric: index >= 2 })),
  rows: byModel.map(([model, weeks]) => {
    const [week, counts] = [...weeks].at(-1)
    return [modelLabel(model), shortLabel(week), counts.mainWithoutCacheRead, counts.childWithoutCacheRead]
  }),
})

const bySession = ({ host, session }) => `${host}:${session}`
const ratio = (total, base) => base ? total / base : null

const countGuidanceActivity = ({ ledger, byId }) => {
  const launches = new Map()
  for (const row of ledger) {
    const group = byId.get(bySession(row))
    if (!group) continue
    if (row.kind === 'prompt') {
      group.scored += 1
      group.corrections += Number(row.correction)
    }
    if (row.kind === 'delegate' && row.group === 'work') {
      group.delegates += 1
      launches.set(row.task, group)
    }
  }
  for (const row of ledger) {
    const group = row.kind === 'follow-up' ? launches.get(row.task) : null
    if (group) group.followUps += 1
  }
}

const guidanceRows = ({ ledger, facts }) => {
  const { byGuidance } = sessionBlock(facts)
  for (const group of Object.values(byGuidance)) Object.assign(group, { scored: 0, corrections: 0, delegates: 0, followUps: 0 })
  const byId = new Map(facts.map((row) => [bySession(row), byGuidance[row.guidance]]))
  countGuidanceActivity({ ledger, byId })
  return Object.entries(byGuidance).sort(([a], [b]) => a.localeCompare(b)).map(([revision, group]) => [
    revision, group.sessions, group.typedPrompts,
    ratio(100 * group.corrections, group.scored) ?? '–',
    ratio(group.followUps, group.delegates) ?? '–',
    ratio(group.tokens, group.measuredSessions) ?? '–',
  ])
}

const sessionFactsSection = ({ weekly, ledger }) => {
  const byModel = tokensByModel(weekly)
  const charts = tokenCharts({ weekly, byModel })
  const facts = ledger.filter(({ kind }) => kind === 'session')
  const { withoutTokens } = sessionBlock(facts)
  const gaps = Object.entries(withoutTokens).map(([host, count]) => `${host === 'claude' ? 'Claude Code' : 'Codex'}: ${formatNumber(count)}`).join(', ')
  const guidance = table({
    caption: 'Guidance revisions',
    scrollLabel: 'Guidance revision metrics',
    head: ['Revision', 'Sessions', 'Typed prompts', 'Corrections / 100 scored', 'Follow-ups / work delegate', 'Tokens / measured session']
      .map((label, index) => ({ label, numeric: index > 0 })),
    rows: guidanceRows({ ledger, facts }),
  })
  return `<section class="session-facts" id="session-facts"><div><h2>Where tokens go</h2><p class="muted">Input, output and cache tokens by model and session start week.</p></div>`
    + (charts.length ? `<div class="charts">${charts.join('')}</div>` : '<p class="muted">No token counts recorded yet.</p>')
    + (gaps ? `<p class="muted">Sessions without token counts — ${escapeHtml(gaps)}.</p>` : '')
    + (byModel.length ? cacheExcludedTable(byModel) : '')
    + guidance + '</section>'
}

const themeRows = ({ ledger, today }) => {
  const since = dateBefore({ date: today, days: 28 })
  const themes = new Map()
  for (const row of ledger.filter((entry) => entry.kind === 'prompt' && entry.correction && entry.date >= since && entry.theme)) {
    const entry = themes.get(row.theme) ?? { corrections: 0, target: row.target, shown: 0, notShown: 0 }
    entry.corrections += 1
    entry.shown += row.miss === 'shown' ? 1 : 0
    entry.notShown += row.miss === 'not_shown' ? 1 : 0
    themes.set(row.theme, entry)
  }
  return [...themes].sort(([, a], [, b]) => b.corrections - a.corrections).slice(0, 20)
    .map(([theme, entry]) => [theme, entry.target ? 'yes' : '', entry.corrections, entry.shown, entry.notShown])
}

// Candidates for a guidance file, from counts: a theme that recurs although its record was shown.
const guidanceCandidates = ({ ledger, today }) => themeRows({ ledger, today }).filter(([, , , shown]) => shown >= 2).map(([theme, , corrections, shown]) => `${theme}: corrected ${corrections} times in 28 days, ${shown} while its record was shown`)

const nightRows = ({ state, metrics }) => Object.entries(state.days).sort(([a], [b]) => b.localeCompare(a)).slice(0, 14).map(([night, day]) => {
  const row = latestByDate(metrics.filter((entry) => entry.instrument === 'nightly' && entry.night === night)).at(-1)
  const probes = row?.model.probes ?? 0
  return [night, day.status, row ? `${formatNumber(row.scored_prompts)} of ${formatNumber(row.eligible_prompts)}` : '', row ? row.model.dispatches - probes : '', row ? probes : '', row?.model.body_bytes ?? '']
})

/** Renders the dashboard from the job's files and writes it. */
export const renderDashboard = ({ paths, state, metrics, ledger, queue, review }) => {
  const today = Object.keys(state.days).sort().at(-1) ?? new Date().toISOString().slice(0, 10)
  const weeks = weeksBack({ today, count: 12 })
  const weekly = weeklyRows({ metrics, weeks })
  const daily = latestByDate(metrics.filter((row) => row.instrument === 'nightly' && row.date >= dateBefore({ date: today, days: 28 })))
  const days = daily.map(({ date }) => date.slice(5))
  const status = state.days[today]?.status ?? 'not run'
  const body = [
    `<header><h1>Field Guide</h1><p class="muted">Night of ${escapeHtml(today)}: ${escapeHtml(status)}. The nightly job changes nothing in the store.</p></header>`,
    tiles({ weekly, review, ledger, today }),
    sessionFactsSection({ weekly, ledger }),
    `<section><h2>Corrections</h2><div class="charts">${[
      figure({ title: 'Target-theme corrections per 100 scored prompts', chart: lineChart({ labels: weeks, series: [{ label: 'this job', className: '', values: weekly.map(({ rate }) => rate) }, ...auditByWeek({ metrics, weeks })] }), key: 'Audit figures count durable corrections per 100 prompts: context only, never a gate.' }),
      figure({ title: 'Eligible and scored prompts, last 28 days', chart: lineChart({ labels: days, series: [{ label: 'eligible', className: 'audit', values: daily.map((row) => row.eligible_prompts) }, { label: 'scored', className: '', values: daily.map((row) => row.scored_prompts) }] }) }),
    ].join('')}</div></section>`,
    `<section><h2>Review loops</h2><div class="charts">${reviewCharts({ review, weeks }).join('')}</div></section>`,
    `<section><h2>Delegation</h2><div class="charts">${delegationCharts({ ledger, weeks }).join('')}</div></section>`,
    table({ caption: 'Themes, last 28 days', head: [{ label: 'Theme' }, { label: 'Target' }, { label: 'Corrections', numeric: true }, { label: 'Shown', numeric: true }, { label: 'Not shown', numeric: true }], rows: themeRows({ ledger, today }) }),
    `<section><h2>Guidance candidates</h2>${guidanceCandidates({ ledger, today }).length ? `<ul>${guidanceCandidates({ ledger, today }).map((line) => `<li>${escapeHtml(line)}</li>`).join('')}</ul>` : '<p class="muted">None.</p>'}</section>`,
    table({ caption: 'Queue', head: [{ label: 'Proposal' }, { label: 'Scope' }, { label: 'Source' }, { label: 'Generality' }, { label: 'Text' }], rows: (queue?.items ?? []).map((item) => [item.kind === 'capture' ? `capture: ${item.theme}` : `standing: ${item.theme ?? item.recordId}`, item.scope ?? 'shared', item.source ?? '', item.generality ?? '', item.submission?.learning ?? `missed while not shown in ${item.sessions} sessions`]) }),
    table({ caption: 'Last 14 nights', head: [{ label: 'Night' }, { label: 'Status' }, { label: 'Scored', numeric: true }, { label: 'Classify requests', numeric: true }, { label: 'Probes', numeric: true }, { label: 'Request bytes', numeric: true }], rows: nightRows({ state, metrics }) }),
  ].join('\n')
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Field Guide nightly</title><style>${styles}</style></head><body><main>${body}</main></body></html>\n`
  writeDurably({ path: paths.dashboard, content: html, root: paths.guideRoot })
  return html
}
