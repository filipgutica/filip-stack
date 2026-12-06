const tokens = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 })
const sumTokens = ({ input, output, cacheRead, cacheWrite }) => input + output + cacheRead + cacheWrite
const addTokens = (target, usage) => {
  for (const field of Object.keys(target)) target[field] += usage[field]
}

const isChild = (kind) => kind === 'delegate' || kind === 'agent-launched'

export const modelTokenTotals = (rows) => {
  const byModel = new Map()
  for (const { sessionKind, models: usage } of rows) {
    for (const entry of usage) {
      const split = byModel.get(entry.model) ?? { main: tokens(), child: tokens() }
      addTokens(isChild(sessionKind) ? split.child : split.main, entry)
      byModel.set(entry.model, split)
    }
  }
  return [...byModel].map(([model, { main, child }]) => ({ model, main: sumTokens(main), child: sumTokens(child) }))
}
