// Session field validators used by the counts-only wire.
const models = /^(?:claude-(?:opus|sonnet|haiku|fable)-[345]-[0-9]|gpt-[56](?:\.[0-9])?(?:-(?:astra|sol|terra|luna|codex|mini|nano|pro))?)$/u
const count = (value) => Number.isSafeInteger(value) && value >= 0
const sessionKinds = ['interactive', 'delegate', 'scheduled', 'agent-launched', 'notice', 'empty']
const toolClasses = ['file', 'shell', 'search', 'delegation', 'connector', 'other']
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

const modelFields = {
  model: (value) => typeof value === 'string' && (value === 'unknown' || models.test(value)),
  ...fieldsOf(tokenFields, count),
}
/** The session ledger row's fields; the wire serializer reuses the ones that leave a machine. */
export const sessionRowFields = {
  host: (value) => value === 'claude' || value === 'codex',
  sessionKind: (value) => sessionKinds.includes(value),
  source: (value) => value === 'personal' || value === 'work',
  typedPrompts: count,
  turns: count,
  tools: (value) => exact(value, fieldsOf(toolClasses, count)),
  wallMinutes: count,
  transcriptRows: count,
  models: (value) => Array.isArray(value) && Object.getPrototypeOf(value) === Array.prototype
    && Reflect.ownKeys(value).length === value.length + 1
    && Array.from({ length: value.length }, (_, index) => Object.getOwnPropertyDescriptor(value, index)?.value).every((entry) => exact(entry, modelFields)),
}

const isChild = (kind) => kind === 'delegate' || kind === 'agent-launched'

export const modelTokenTotals = (rows) => {
  const byModel = new Map()
  for (const { sessionKind, models: usage } of rows) {
    for (const entry of usage) {
      const split = byModel.get(entry.model) ?? { main: tokens(), child: tokens() }
      addTokens(isChild(sessionKind) ? split.child : split.main, entry)
      byModel.set(entry.model, split)
      byModel.set(entry.model, split)
    }
  }
  return [...byModel].map(([model, { main, child }]) => ({ model, main: sumTokens(main), child: sumTokens(child) }))
}
