export const t3 = (name) => `mcp__t3-code__${name}`

// Arguments or a result given as an object or JSON text; text that is not JSON reads as empty.
export const argumentsOf = (value) => {
  if (typeof value !== 'string') return value ?? {}
  try {
    return JSON.parse(value)
  } catch {
    return {}
  }
}

// A call under the name of the tool it runs. Codex puts its native agent tools in the
// collaboration namespace. T3 Code's generic tool_call names the tool, bare or in full, and its
// arguments; it is read as that tool's call, under the same tool-use ID.
export const unwrapToolCall = (event) => {
  if (event.name?.startsWith('collaboration__')) return { ...event, name: event.name.slice('collaboration__'.length) }
  if (event.name !== t3('tool_call')) return event
  const name = String(event.input?.name ?? '')
  return { ...event, name: name.startsWith('mcp__') ? name : t3(name), input: argumentsOf(event.input?.arguments) }
}
