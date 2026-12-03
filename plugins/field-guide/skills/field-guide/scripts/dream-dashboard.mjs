// The local dashboard: one self-contained HTML file, regenerated each run. It embeds the design
// system's token values, so it loads no font, script, or stylesheet from anywhere.
import { dateBefore, isoWeek, writeDurably } from './dream-state.mjs'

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
.label{fill:var(--color-muted);font-size:11px}
.line{fill:none;stroke:var(--color-accent);stroke-width:2}
.line.audit{stroke:var(--color-muted);stroke-dasharray:4 3}
.line.second{stroke:var(--color-success)}
.line.third{stroke:var(--color-warning)}
.dot{fill:var(--color-accent)}
.dot.audit{fill:var(--color-muted)}
.dot.second{fill:var(--color-success)}
.dot.third{fill:var(--color-warning)}
.key{color:var(--color-muted);font-size:var(--text-xs);margin-top:.5rem}
.table{overflow-x:auto}
table{width:100%;border-collapse:collapse;font-size:var(--text-sm)}
th,td{text-align:left;padding:.375rem .5rem;border-bottom:1px solid var(--color-border-subtle);vertical-align:top}
th{color:var(--color-muted);font-weight:500}
td.n,th.n{text-align:right}
ul{margin:0;padding-left:1.25rem}
@media (max-width:640px){main{padding:1.5rem 1rem 3rem;gap:2rem}}
`

const chartWidth = 320
const chartHeight = 140
const pad = { left: 32, right: 8, top: 8, bottom: 22 }

const finite = (value) => typeof value === 'number' && Number.isFinite(value)

// A line chart on shared x labels. Each series is { label, values, className }; null values leave a gap.
const lineChart = ({ labels, series }) => {
  const values = series.flatMap(({ values: list }) => list.filter(finite))
  if (values.length === 0) return '<p class="muted">No data yet.</p>'
  const max = Math.max(...values, 1)
  const x = (index) => pad.left + ((chartWidth - pad.left - pad.right) * index) / Math.max(1, labels.length - 1)
  const y = (value) => pad.top + (chartHeight - pad.top - pad.bottom) * (1 - value / max)
  const paths = series.map(({ values: list, className }) => {
    const parts = list.map((value, index) => (finite(value) ? `${x(index).toFixed(1)},${y(value).toFixed(1)}` : null))
    const d = parts.reduce((path, point, index) => (point ? `${path}${index === 0 || !parts[index - 1] ? 'M' : 'L'}${point}` : path), '')
    // A dot on each point, so a week with no neighbour still shows.
    const dots = list.map((value, index) => (finite(value) ? `<circle class="dot ${className}" cx="${x(index).toFixed(1)}" cy="${y(value).toFixed(1)}" r="2.5"/>` : '')).join('')
    return `<path class="line ${className}" d="${d}"/>${dots}`
  }).join('')
  const ticks = [labels[0], labels.at(-1)].map((label, index) => `<text class="label" x="${index === 0 ? pad.left : chartWidth - pad.right}" y="${chartHeight - 6}" text-anchor="${index === 0 ? 'start' : 'end'}">${escapeHtml(label)}</text>`).join('')
  return `<svg viewBox="0 0 ${chartWidth} ${chartHeight}" role="img" aria-label="${escapeHtml(series.map(({ label }) => label).join(', '))}">`
    + `<line class="axis" x1="${pad.left}" x2="${chartWidth - pad.right}" y1="${y(0)}" y2="${y(0)}"/>`
    + `<text class="label" x="${pad.left - 4}" y="${y(max) + 4}" text-anchor="end">${escapeHtml(Number(max.toFixed(1)))}</text>`
    + `<text class="label" x="${pad.left - 4}" y="${y(0) + 4}" text-anchor="end">0</text>${paths}${ticks}</svg>`
}

const figure = ({ title, chart, key }) => `<figure><figcaption>${escapeHtml(title)}</figcaption>${chart}${key ? `<p class="key">${escapeHtml(key)}</p>` : ''}</figure>`

const latestByDate = (rows) => [...new Map(rows.map((row) => [row.date, row])).values()].sort((a, b) => a.date.localeCompare(b.date))

const weeksBack = ({ today, count }) => Array.from({ length: count }, (_, index) => isoWeek(dateBefore({ date: today, days: 7 * (count - 1 - index) })))

const sum = (rows, pick) => rows.reduce((total, row) => total + (pick(row) ?? 0), 0)

const weekRate = (rows) => {
  const eligible = sum(rows, (row) => row.eligible_prompts)
  return eligible ? Number(((100 * sum(rows, (row) => row.target_theme_corrections)) / eligible).toFixed(2)) : null
}

const auditRate = (row) => (row && row.user_prompts ? Number(((100 * (row.durable ?? 0)) / row.user_prompts).toFixed(2)) : null)

/** A week is complete with 7 days of rows, at least 150 eligible prompts, and at least 90% of them scored. */
const completeWeek = (rows) => {
  const eligible = sum(rows, (row) => row.eligible_prompts)
  return rows.length >= 7 && eligible >= 150 && sum(rows, (row) => row.scored_prompts) >= 0.9 * eligible
}

const tiles = ({ daily, weekly, review }) => {
  const thisWeek = weekly.at(-1)
  const claudeChars = daily.at(-1)?.hook_chars?.filter(({ host }) => host === 'claude') ?? []
  const medianChars = claudeChars.length ? Math.max(...claudeChars.map(({ median }) => median ?? 0)) : null
  const items = [
    { label: 'Target-theme corrections this week', value: thisWeek ? `${thisWeek.target}` : '–', note: thisWeek?.rate === null || !thisWeek ? '' : `${thisWeek.rate} per 100 eligible prompts${thisWeek.complete ? '' : ', week not complete'}` },
    { label: 'Capture share, last night', value: daily.at(-1)?.capture_share === null || !daily.length ? '–' : `${Math.round(daily.at(-1).capture_share * 100)}%`, note: 'durable corrections with no prior record' },
    { label: 'Hook characters per session', value: medianChars === null ? '–' : String(medianChars), note: 'Claude, highest bucket median, last night' },
    { label: 'Sol rounds per run, last week', value: review?.summary?.rounds_per_run?.mean ?? '–', note: `${review?.summary?.sol_loop_runs ?? 0} runs` },
  ]
  return `<section class="tiles" aria-label="Done numbers">${items.map(({ label, value, note }) => `<div class="tile"><span class="muted">${escapeHtml(label)}</span><b>${escapeHtml(value)}</b>${note ? `<span class="muted">${escapeHtml(note)}</span>` : ''}</div>`).join('')}</section>`
}

const weeklyRows = ({ metrics, weeks }) => weeks.map((week) => {
  const rows = latestByDate(metrics.filter((row) => row.instrument === 'nightly' && row.week === week))
  return { week, rows, target: sum(rows, (row) => row.target_theme_corrections), rate: weekRate(rows), complete: completeWeek(rows) }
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
    figure({ title: 'New blocker and should findings per round', chart: lineChart({ labels: weeks, series: yieldSeries }), key: 'Solid: round 1. Green: round 2. Amber: round 3 and later.' }),
    figure({ title: 'Escaped fixes per week', chart: lineChart({ labels: weeks, series: [{ label: 'escaped fixes', className: '', values: weeks.map((week) => escaped.get(week)?.escapedFixes ?? null) }, { label: 'reviewed PRs', className: 'audit', values: weeks.map((week) => escaped.get(week)?.reviewedPrs ?? null) }] }), key: review?.escaped?.status === 'measured' ? 'Solid: fix PRs within 7 days touching a reviewed PR\'s files. Dashed: reviewed PRs.' : 'Not measured: gh was unavailable.' }),
    figure({ title: 'Round-1 findings an author could prevent', chart: lineChart({ labels: weeks, series: [{ label: 'share', className: '', values: weeks.map((week) => byWeek.get(week)?.yield.round1PreventableShare ?? null) }] }), key: 'Docs drift, unsupported PR claims, viewport and accessibility, tests that pass without the fix.' }),
    figure({ title: 'Sol rounds per run', chart: lineChart({ labels: weeks, series: [{ label: 'rounds per run', className: '', values: weeks.map((week) => byWeek.get(week)?.rounds_per_run.mean ?? null) }] }) }),
  ]
}

const table = ({ caption, head, rows }) => (rows.length === 0
  ? `<section><h2>${escapeHtml(caption)}</h2><p class="muted">None.</p></section>`
  : `<section><h2>${escapeHtml(caption)}</h2><div class="table"><table><thead><tr>${head.map(({ label, numeric }) => `<th${numeric ? ' class="n"' : ''}>${escapeHtml(label)}</th>`).join('')}</tr></thead><tbody>${rows.map((cells) => `<tr>${cells.map((cell, index) => `<td${head[index].numeric ? ' class="n"' : ''}>${escapeHtml(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table></div></section>`)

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
  return [night, day.status, row ? `${row.scored_prompts} of ${row.eligible_prompts}` : '', row?.model.dispatches ?? '', row?.model.body_bytes ?? '']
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
    tiles({ daily, weekly, review }),
    `<section><h2>Corrections</h2><div class="charts">${[
      figure({ title: 'Target-theme corrections per 100 eligible prompts', chart: lineChart({ labels: weeks, series: [{ label: 'nightly', className: '', values: weekly.map(({ rate }) => rate) }, ...auditByWeek({ metrics, weeks })] }), key: 'Solid: this job. Dashed: audit figures (durable corrections per 100 prompts), context only, never a gate.' }),
      figure({ title: 'Eligible and scored prompts, last 28 days', chart: lineChart({ labels: days, series: [{ label: 'eligible', className: 'audit', values: daily.map((row) => row.eligible_prompts) }, { label: 'scored', className: '', values: daily.map((row) => row.scored_prompts) }] }), key: 'Dashed: eligible. Solid: scored.' }),
    ].join('')}</div></section>`,
    `<section><h2>Review loops</h2><div class="charts">${reviewCharts({ review, weeks }).join('')}</div></section>`,
    table({ caption: 'Themes, last 28 days', head: [{ label: 'Theme' }, { label: 'Target' }, { label: 'Corrections', numeric: true }, { label: 'Shown', numeric: true }, { label: 'Not shown', numeric: true }], rows: themeRows({ ledger, today }) }),
    `<section><h2>Guidance candidates</h2>${guidanceCandidates({ ledger, today }).length ? `<ul>${guidanceCandidates({ ledger, today }).map((line) => `<li>${escapeHtml(line)}</li>`).join('')}</ul>` : '<p class="muted">None.</p>'}</section>`,
    table({ caption: 'Queue', head: [{ label: 'Proposal' }, { label: 'Scope' }, { label: 'Source' }, { label: 'Generality' }, { label: 'Text' }], rows: (queue?.items ?? []).map((item) => [item.kind === 'capture' ? `capture: ${item.theme}` : `standing: ${item.theme ?? item.recordId}`, item.scope ?? 'shared', item.source ?? '', item.generality ?? '', item.submission?.learning ?? `missed while not shown in ${item.sessions} sessions`]) }),
    table({ caption: 'Last 14 nights', head: [{ label: 'Night' }, { label: 'Status' }, { label: 'Scored', numeric: true }, { label: 'Dispatches', numeric: true }, { label: 'Body bytes', numeric: true }], rows: nightRows({ state, metrics }) }),
  ].join('\n')
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Field Guide nightly</title><style>${styles}</style></head><body><main>${body}</main></body></html>\n`
  writeDurably({ path: paths.dashboard, content: html })
  return html
}
