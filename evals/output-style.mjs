// Prompts and scoring for the output-style probe. Both prompts give the model the
// rendered Claude guidance from the working tree, then an output style: Claude Code's
// built-in Concise style, which machines used before, or host-config's Brief style.
// The scorer measures the reply, so the two styles can be compared on the same facts.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderGuidance } from './host-guidance.mjs'

const repoRoot = new URL('../', import.meta.url).pathname

// Claude Code's built-in Concise style, as Claude Code renders it into the system prompt.
const concise = `# Output Style: Concise
You are an interactive CLI tool that helps users with software engineering tasks. Keep your responses short and direct while doing the work just as thoroughly.

# Concise Style Active
The user chose brevity over narration. You should:

1. **Lead with the result** — Your first sentence answers "what happened" or "what's the answer." No preamble ("Let me...", "Now I'll...") and no closing recap of what you already said.
2. **Cut narration, keep substance** — Don't restate the request, the plan, or each step you took. Report outcomes, decisions, and anything the user must act on.
3. **Short by default** — Answer simple questions in 1-3 sentences of plain prose. Use headers, tables, and bullet lists only when they carry real structure, never as decoration.
4. **State things plainly** — Skip hedging boilerplate. Mention a caveat only when it changes what the user should do next.
5. **Give full detail on request** — When the user asks for an explanation or detail, answer completely. Conciseness never means withholding requested information.
6. **Never trade correctness for brevity** — Error reports, failing test output, security warnings, and confirmations for destructive actions keep their full content.

Where these rules conflict with more general communication or formatting guidance elsewhere in your instructions, these rules win.`

// Brief as Claude Code renders a custom style: its name as a heading, then the body without front matter.
const brief = () => {
  const text = readFileSync(join(repoRoot, 'host-config/claude/output-styles/brief.md'), 'utf8')
  return `# Output Style: Brief\n${text.replace(/^---\n[\s\S]*?\n---\n/u, '').trim()}`
}

const messages = ({ style, vars }) => [
  { role: 'system', content: `${renderGuidance('head').claude}\n\n${style}\n\n${vars.role}` },
  { role: 'user', content: vars.question },
]
export const conciseStyle = ({ vars }) => messages({ style: concise, vars })
export const briefStyle = ({ vars }) => messages({ style: brief(), vars })

const words = (text) => text.split(/\s+/u).filter(Boolean).length

// Measures the reply before any Current state footer and in all. Each test sets word budgets and
// whether the footer and a bold first line are required. Nested bullets always fail.
export function scoreReply(output, { test }) {
  const { maxWords, maxTotal = Infinity, footer = false, boldStart = false } = test.metadata
  const text = String(output ?? '').trim()
  const [body, tail] = text.split(/^## Current state\b/mu)
  const count = words(body)
  const total = words(text)
  const problems = []
  if (count > maxWords) problems.push(`${count} words before the footer, budget ${maxWords}`)
  if (total > maxTotal) problems.push(`${total} words in all, budget ${maxTotal}`)
  if (footer && tail === undefined) problems.push('no Current state footer')
  if (!footer && tail !== undefined) problems.push('unexpected Current state footer')
  if (boldStart && !/^\*\*[^*]+\*\*/u.test(body)) problems.push('first line is not a bold outcome')
  if (/^[ \t]{2,}[-*] /mu.test(body)) problems.push('nested bullets')
  const pass = problems.length === 0
  return { pass, score: Number(pass), reason: pass ? `${count} words before the footer, ${total} in all` : problems.join('; ') }
}
