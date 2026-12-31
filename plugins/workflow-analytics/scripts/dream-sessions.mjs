// The session ledger contract and token accounting. Transcript labels enter it only as model
// names in the allowlist, with other names grouped under "unknown".
const models = /^(?:codex-auto-review|claude-(?:opus|sonnet|haiku|fable)-[345]-[0-9]|gpt-[56](?:\.[0-9])?(?:-(?:astra|sol|terra|luna|codex|mini|nano|pro))?|gemini-[345](?:\.[0-9])?-(?:neon|pro|flash))$/u
/** A listed model's name, or "unknown". No other text leaves a machine as a model. */
export const modelOf = (value) => {
  const model = typeof value === 'string' ? value.replace(/\[1m\]$/u, '').replace(/^(claude-.+)-\d{8}$/u, '$1') : ''
  return models.test(model) ? model : 'unknown'
}

const count = (value) => Number.isSafeInteger(value) && value >= 0
const hash = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value)
const revision = (value) => typeof value === 'string' && /^[a-f0-9]{7,64}(?:\+dirty)?$/u.test(value)
const date = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(value)
const sessionKinds = ['interactive', 'delegate', 'scheduled', 'agent-launched', 'notice', 'empty']
export const toolClasses = ['file', 'shell', 'search', 'delegation', 'connector', 'other']
const fieldsOf = (fields, value) => Object.fromEntries(fields.map((field) => [field, value]))
const tokenFields = ['input', 'output', 'cacheRead', 'cacheWrite']
const tokens = () => fieldsOf(tokenFields, 0)
const sumTokens = ({ input, output, cacheRead, cacheWrite }) => input + output + cacheRead + cacheWrite
const addTokens = (target, usage) => {
  for (const field of tokenFields) target[field] += usage[field]
}

/** Whether a plain object has exactly the validators' keys, each passing its validator. */
export const exact = (value, validators) => value !== null && typeof value === 'object'
  && Reflect.ownKeys(value).length === Object.keys(validators).length
  && Object.entries(validators).every(([key, validate]) => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    return descriptor && validate(descriptor.value)
  })
  && Object.getPrototypeOf(value) === Object.prototype

export const modelName = (value) => typeof value === 'string' && (value === 'unknown' || models.test(value))
const modelFields = {
  model: modelName,
  ...fieldsOf(tokenFields, count),
}
/** The session ledger row's fields; the wire serializer reuses the ones that leave a machine. */
export const sessionRowFields = {
  id: (value) => typeof value === 'string' && /^session:[a-f0-9]{64}$/u.test(value),
  kind: (value) => value === 'session',
  date,
  host: (value) => value === 'claude' || value === 'codex',
  session: hash,
  sessionKind: (value) => sessionKinds.includes(value),
  source: (value) => value === 'personal' || value === 'work',
  repo: (value) => value === null || hash(value),
  guidance: (value) => value === 'unknown' || revision(value),
  typedPrompts: count,
  turns: count,
  tools: (value) => exact(value, fieldsOf(toolClasses, count)),
  wallMinutes: count,
  transcriptRows: count,
  models: (value) => Array.isArray(value) && Object.getPrototypeOf(value) === Array.prototype
    && Reflect.ownKeys(value).length === value.length + 1
    && Array.from({ length: value.length }, (_, index) => Object.getOwnPropertyDescriptor(value, index)?.value).every((entry) => exact(entry, modelFields)),
}

/** The JSONL write boundary rejects additional fields, including fields nested in a model or tool count. */
export const assertSessionRow = (row) => {
  if (!exact(row, sessionRowFields)) throw new Error('invalid session ledger row')
}

export const observeGuidance = ({ observations = [], commit, now }) => {
  if (!revision(commit)) return observations
  const ordered = [...observations.filter(({ at }) => at !== now), { at: now, revision: commit }].sort((a, b) => a.at - b.at)
  return ordered.filter((observation, index) => ordered[index - 1]?.revision !== observation.revision)
}

const usageByModel = (calls) => {
  const groups = new Map()
  for (const { model, usage } of calls) {
    const group = groups.get(model) ?? { model, ...tokens() }
    addTokens(group, usage)
    groups.set(model, group)
  }
  return [...groups.values()].sort((a, b) => a.model.localeCompare(b.model))
}

// Claude writes the same usage on thinking, text and tool blocks of one response. Forked rows
// belong to the original session, even when the fork has new row UUIDs.
export const claudeUsage = (rows) => {
  const calls = new Map()
  for (const { message, type, uuid } of rows) {
    if (type !== 'assistant' || !message?.usage || message.model === '<synthetic>') continue
    const { input_tokens: input, output_tokens: output, cache_read_input_tokens: cacheRead, cache_creation_input_tokens: cacheWrite } = message.usage
    const usage = { input, output, cacheRead: cacheRead ?? 0, cacheWrite: cacheWrite ?? 0 }
    if (!Object.values(usage).every(count)) continue
    const id = message.id ?? uuid ?? Symbol()
    const previous = calls.get(id)
    const highest = Object.fromEntries(tokenFields.map((field) => [field, Math.max(usage[field], previous?.usage[field] ?? 0)]))
    // A response keeps the model its first row names, so a later row never moves its usage and a
    // session's day slices sum to the whole session.
    calls.set(id, { model: previous?.model ?? modelOf(message.model), usage: highest })
  }
  return usageByModel(calls.values())
}

const codexTokens = (usage) => {
  if (!usage) return null
  const { input_tokens: input, output_tokens: output } = usage
  const cacheRead = usage.cached_input_tokens ?? 0
  const cacheWrite = usage.cache_write_input_tokens ?? 0
  if (![input, output, cacheRead, cacheWrite].every(count) || cacheRead > input) return null
  return { input: input - cacheRead, output, cacheRead, cacheWrite }
}

const equalTokens = (a, b) => tokenFields.every((field) => a[field] === b[field])

// A reset can exceed the old cumulative total on its first call. In that case the cumulative
// snapshot equals the last call's usage. A replay of the previous snapshot still adds nothing.
const codexBaseline = ({ current, previous, last }) => {
  if (equalTokens(current, previous)) return previous
  if (last && equalTokens(current, last)) return tokens()
  return tokenFields.some((field) => current[field] < previous[field]) ? tokens() : previous
}

// Codex publishes cumulative counts, including when a snapshot repeats after a model change.
// Cached reads are included in input. Output already includes reasoning tokens.
export const codexUsage = (rows) => {
  let model = 'unknown'
  let previous = tokens()
  const calls = []
  for (const row of rows) {
    if (row.type === 'turn_context' && typeof row.payload?.model === 'string') model = modelOf(row.payload.model)
    if (row.type !== 'event_msg' || row.payload?.type !== 'token_count') continue
    const info = row.payload.info
    const current = codexTokens(info?.total_token_usage)
    if (!current) continue
    const baseline = codexBaseline({ current, previous, last: codexTokens(info.last_token_usage) })
    const usage = Object.fromEntries(tokenFields.map((field) => [field, current[field] - baseline[field]]))
    if (sumTokens(usage) > 0) calls.push({ model, usage })
    previous = current
  }
  return usageByModel(calls)
}

/**
 * Each model's usage in `after` less its usage in `before`, as one day's share of a session. A
 * model new in `after` is kept whole; one with nothing new is left out.
 */
export const usageSince = ({ after, before }) => after.flatMap((entry) => {
  const earlier = before.find(({ model }) => model === entry.model)
  if (!earlier) return [entry]
  const usage = Object.fromEntries(tokenFields.map((field) => [field, Math.max(0, entry[field] - earlier[field])]))
  return sumTokens(usage) > 0 ? [{ model: entry.model, ...usage }] : []
})

const toolCounts = (classes) => {
  const totals = fieldsOf(toolClasses, 0)
  for (const name of classes) totals[name] += 1
  return totals
}

export const sessionRow = ({ session, date: day, id, source, repo, observations }) => ({
  id,
  kind: 'session',
  date: day,
  host: session.host,
  session: session.hash,
  sessionKind: session.facts.kind === 'subagent' ? 'delegate' : session.facts.kind,
  source,
  repo,
  guidance: observations.findLast(({ at }) => at <= session.facts.started)?.revision ?? 'unknown',
  typedPrompts: session.facts.typedPrompts,
  turns: session.facts.turns,
  tools: toolCounts(session.facts.tools),
  wallMinutes: session.facts.wallMinutes,
  transcriptRows: session.facts.transcriptRows,
  models: session.facts.models,
})

const isChild = (kind) => kind === 'delegate' || kind === 'agent-launched'

export const sessionBlock = (rows) => {
  const byKind = fieldsOf(sessionKinds, 0)
  const byModel = {}
  const byGuidance = {}
  const withoutTokens = {}
  for (const { host, sessionKind, models: usage, guidance, typedPrompts } of rows) {
    byKind[sessionKind] += 1
    const revision = byGuidance[guidance] ??= { sessions: 0, typedPrompts: 0, tokens: 0, measuredSessions: 0 }
    revision.sessions += 1
    revision.typedPrompts += typedPrompts
    revision.measuredSessions += Number(usage.length > 0)
    if (usage.length === 0) withoutTokens[host] = (withoutTokens[host] ?? 0) + 1
    for (const entry of usage) {
      const split = byModel[entry.model] ??= { main: tokens(), child: tokens() }
      addTokens(isChild(sessionKind) ? split.child : split.main, entry)
      revision.tokens += sumTokens(entry)
    }
  }
  return { byKind, byModel, byGuidance, withoutTokens }
}

export const modelTokenTotals = (block) => Object.entries(block?.byModel ?? {}).map(([model, { main, child }]) => ({
  model, main: sumTokens(main), child: sumTokens(child),
  mainWithoutCacheRead: sumTokens(main) - main.cacheRead,
  childWithoutCacheRead: sumTokens(child) - child.cacheRead,
}))
