// Where new tokens went: a machine, then a model, then the main agent or its sub-agents. It imports no code, so Node's tests can load it alone.
type Row = { machine: string; models?: { model: string; newTokens: number; subAgentTokens: number }[] }
/** One model's new tokens on one machine over the period, whole and the part that sub-agents used. */
export type Split = { machine: string; model: string; newTokens: number; subAgentTokens: number }
export type Flow = {
  columns: { label: string; nodes: { id: string; label: string; slot?: 1 | 2 }[] }[]
  links: { source: string; target: string; value: number }[]
  /** How many models the last node of the middle column stands for. */
  folded: number
}

const largestModels = 5
const agents = { main: 'agent:main', sub: 'agent:sub' }
// Its prefix is not a model's, so no model can have this id.
const other = 'models:other'

// A phone cuts long names, and the versions of one model would read the same. The table under Counts has the whole name.
const shortName = (model: string) => model.replace(/^claude-/u, '')

const total = (splits: Split[], field: 'newTokens' | 'subAgentTokens' = 'newTokens') => splits.reduce((sum, split) => sum + split[field], 0)
const groupBy = (splits: Split[], keyOf: (split: Split) => string) => {
  const groups = new Map<string, Split[]>()
  for (const split of splits) groups.set(keyOf(split), [...(groups.get(keyOf(split)) ?? []), split])
  return groups
}

/** Every machine and model with a token record, each once. */
export const tokenSplits = (rows: Row[]): Split[] => {
  const daily = rows.flatMap(({ machine, models = [] }) => models.map((model) => ({ machine, ...model })))
  return [...groupBy(daily, ({ machine, model }) => `${machine} ${model}`).values()]
    .map((days) => ({ ...days[0], newTokens: total(days), subAgentTokens: total(days, 'subAgentTokens') }))
}

/**
 * The flow over the given machines, in their order. Small models share one node. A machine in `idle` reported and ran
 * nothing, so it measured 0. Any other machine without a token record has no link, because its tokens are unknown.
 */
export const tokenFlow = ({ splits, machines, idle }: { splits: Split[]; machines: { id: string; label: string }[]; idle: string[] }): Flow => {
  const ranked = [...groupBy(splits, ({ model }) => model)].map(([model, own]) => ({ model, amount: total(own) }))
    .sort((a, b) => b.amount - a.amount || a.model.localeCompare(b.model)).map(({ model }) => model)
  // One model alone keeps its name, because "Other" would take the same room.
  const named = ranked.length > largestModels + 1 ? ranked.slice(0, largestModels) : ranked
  const folded = ranked.length - named.length
  const nodeOf = (model: string) => (named.includes(model) ? `model:${model}` : other)
  const byModel = groupBy(splits, ({ model }) => nodeOf(model))
  const models = [...named.map((model) => ({ id: nodeOf(model), label: shortName(model) })), ...(folded ? [{ id: other, label: `Other (${folded})` }] : [])]
  return {
    columns: [
      { label: 'Machine', nodes: machines.map(({ id, label }) => ({ id: `machine:${id}`, label })) },
      { label: 'Model', nodes: models },
      // The colours that these two have in the daily chart.
      { label: 'Used by', nodes: [{ id: agents.main, label: 'Main agent', slot: 1 }, { id: agents.sub, label: 'Sub-agents', slot: 2 }] },
    ],
    links: [
      ...machines.flatMap(({ id }) => {
        const own = groupBy(splits.filter(({ machine }) => machine === id), ({ model }) => nodeOf(model))
        if (!own.size && idle.includes(id)) return models.slice(0, 1).map((model) => ({ source: `machine:${id}`, target: model.id, value: 0 }))
        return [...own].map(([target, group]) => ({ source: `machine:${id}`, target, value: total(group) }))
      }),
      ...[...byModel].flatMap(([source, group]) => {
        const sub = total(group, 'subAgentTokens')
        return [{ source, target: agents.main, value: total(group) - sub }, { source, target: agents.sub, value: sub }]
      }),
    ],
    folded,
  }
}
