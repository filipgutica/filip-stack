import { argumentsOf, t3, unwrapToolCall } from './dream-tool-calls.mjs'

// A field of the delegate_task result. Claude gives JSON text; Codex may wrap it in a string, so
// the quotes may be escaped.
export const resultField = ({ text, field }) => text.match(new RegExp(`\\\\?"${field}\\\\?"\\s*:\\s*\\\\?"([^"\\\\]+)`, 'u'))?.[1] ?? null

// T3 sends Claude a batch of reports. Split before matching so one task cannot
// contribute its sibling's verdict. A short suffix or a title alone is ambiguous.
const inlineReports = (text, thread, task) => {
  if (!thread || !text.startsWith('Delegated task ')) return []
  const reports = text.split(/\n\n(?=Delegated task )/u)
  return reports.flatMap(report => {
    const [header, ...body] = report.split('\n')
    return header.endsWith(`[completed] in child thread ${thread} (…${task.slice(-4)}):`) ? [body.join('\n')] : []
  })
}

// Codex can read a status through a code tool. Never execute its input or
// attribute combined output to one of several calls.
const statusTask = (event) => {
  const { name, input } = unwrapToolCall(event)
  if (name === t3('task_status')) return input?.taskId
  if (name !== 'exec' || typeof input?.command !== 'string') return null
  const code = input.command
  if (code.indexOf('tools.') !== code.lastIndexOf('tools.')) return null
  return code.match(/tools\.mcp__t3_code__task_status\(\s*\{\s*["']?taskId["']?\s*:\s*["']([^"']+)["']/u)?.[1]
}

const outputOf = text => text.replace(/^(?:Script completed[^]*?|Wall time: [\d.]+ seconds)\nOutput:\n/u, '')

const statusSummary = (text, task) => {
  const output = outputOf(text)
  const result = argumentsOf(output)
  if (result?.taskId && result.taskId !== task) return ''
  if (result?.status && result.status !== 'completed') return ''
  if (result?.workState && result.workState !== 'result_available') return ''
  if (typeof result?.summary === 'string') return result.summary
  // A code tool can return only the summary.
  return /^\s*[\[{]/u.test(output) ? '' : output
}

export const t3ReviewResult = (own, later, verdictOf) => {
  const task = resultField({ text: own, field: 'taskId' })
  if (!task) return ''
  const thread = resultField({ text: own, field: 'childThreadId' })
  const reports = later.filter(event => event.kind === 'user')
    .flatMap(event => event.parts ?? [event.text])
    .flatMap(part => inlineReports(part, thread, task))
  if (reports.length) return reports[0]
  const reads = new Set()
  let fallback = ''
  for (const event of later) {
    if (event.kind === 'tool' && event.toolUseId && statusTask(event) === task) reads.add(event.toolUseId)
    if (event.kind === 'result' && reads.has(event.toolUseId)) {
      const summary = statusSummary(event.text, task)
      // An early read can print null or a timeout. Prefer the first
      // verdict, retaining unlabelled findings when no verdict arrives.
      if (verdictOf(summary)) return summary
      if (summary) fallback = summary
    }
  }
  return fallback
}
