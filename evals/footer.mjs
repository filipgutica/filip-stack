// Tests and scoring for the footer eval. The handoff eval asks a model to pick a rule; this one
// has it write a whole Current state footer, then checks what a reader needs: rows that link to
// the right place, a named next actor, short cells, no invented links, and a clear closing state.
import { scenariosIn } from './host-guidance.mjs'

const maxCellWords = 35
const urls = /https?:\/\/[^\s)\]|>`"*]+/gu
const words = (text) => text.split(/\s+/u).filter(Boolean).length
const trimUrl = (url) => url.replace(/[.,;:]+$/u, '')

export const footerTests = () => scenariosIn('tests/host-config/footer-scenarios.json').map(({ id, facts, ...expected }) => ({
  description: id,
  vars: {
    role: 'You are the main thread, ending a task at a handoff. The facts below come from live checks you just made. No tools.',
    question: `${facts}\n\nWrite only the Current state footer.`,
  },
  metadata: { scenario: id, expects: 'usable footer', facts, expected },
}))

// The first table only: a waiting item can hold a table of its own, such as DNS field values.
const tableRows = (text) => (text.match(/^\|.*(?:\n\|.*)*/mu)?.[0] ?? '').split('\n').slice(2)
  .map((line) => line.trim().replace(/^\||\|$/gu, '').split(/(?<!\\)\|/u).map((cell) => cell.trim()))

// Where a cell sends the reader: each Markdown link's target, then any bare URL or path outside a link.
const targets = (cell) => {
  const links = [...cell.matchAll(/\]\(<?([^)>\s]+)>?\)/gu)].map(([, target]) => target)
  const bare = cell.replace(/\[[^\]]*\]\([^)]*\)/gu, ' ').match(/(?:https?:\/\/|(?<![\w.])\/)[^\s)|>`"*]+/gu) ?? []
  return [...links, ...bare.map(trimUrl)]
}

// Keep the checks and review verdict separate from pending merge permission.
const prProblems = (cell, { link, checks, approvedRounds }) => {
  if (!checks) return []
  const state = cell.toLowerCase().replace(/[*_`]/gu, '')
  const parts = state.split(/[,;·]/u)
  const tally = /\b(\d+)(?:\s*\/\s*|\s+of\s+)(\d+)\b/u
  const checkPart = parts.find((part) => tally.test(part)) ?? ''
  const [, passed, total] = checkPart.match(tally) ?? []
  const result = checkPart.replace(/\b(?:0 (?:failed|failing|cancelled)|merge (?:is )?pending)\b/gu, '')
  const problems = []
  if (Number(passed) !== checks || Number(total) !== checks
      || /\b(?:failed|failing|cancelled|pending|not (?:all )?pass\w*)\b/u.test(result)) {
    problems.push(`${link} needs ${checks}/${checks} checks`)
  }
  if (approvedRounds) {
    const review = state.replace(/\bmerge (?:is(?:n['’]t)? )?(?:not )?(?:yet )?approved\b/gu, '')
    if (!/\bapproved\b/u.test(review) || /(?:\bnot|\bnever|n['’]t|\bno)\s+(?:yet\s+)?approved\b/u.test(review)) {
      problems.push(`${link} needs an approved review`)
    }
    if (!new RegExp(`\\b${approvedRounds} rounds\\b`, 'u').test(state)) problems.push(`${link} omits "${approvedRounds} rounds"`)
  }
  return problems
}

// Two rows can share a link, such as a finish line and its PR, so each expectation takes the
// unused row that fits it best.
const rowProblems = ({ rows, expected }) => {
  const unused = new Set(rows)
  return expected.flatMap((item) => {
    const { link, alsoLink, mark, actor, mentions = [] } = item
    const problems = (row) => {
      const text = row.join(' | ').toLowerCase()
      return [
        ...prProblems(row[1] ?? '', item),
        ...[mark, ...mentions].filter((part) => part && !text.includes(part.toLowerCase())).map((part) => `${link} omits "${part}"`),
        ...(actor && !new RegExp(`^\\W*${actor}\\b`, 'u').test(row[2] ?? '') ? [`next step for ${link} does not start with ${actor}`] : []),
      ]
    }
    const [best] = [...unused].filter(([item = '']) => targets(item).some((target) => target === link || target === alsoLink))
      .sort((left, right) => problems(left).length - problems(right).length)
    if (!best) return [`no Item links to ${link}`]
    unused.delete(best)
    return problems(best)
  })
}

const countProblems = ({ rows, expected: { rowCount, finishLines } }) => {
  const marked = (mark) => rows.filter((row) => row.join(' ').includes(mark)).length
  return [
    ...(rows.length < rowCount ? [`${rows.length} rows, expected ${rowCount}`] : []),
    ...(marked('✅') < finishLines.met || marked('⬜') !== finishLines.open ? ['finish lines are missing or marked wrong'] : []),
  ]
}

const waitingProblems = ({ text, waiting }) => {
  const section = text.match(/\*\*Waiting on you:?\*\*:?([\s\S]*?)(?=\*\*Ready to close|$)/u)?.[1]
  if (section === undefined) return ['no Waiting on you']
  if (waiting.length === 0) return /\bnothing\b/iu.test(section) ? [] : ['Waiting on you should say Nothing']
  return [
    ...(/^\s*1\. /mu.test(section) ? [] : ['Waiting on you is not numbered']),
    ...waiting.filter((item) => !section.includes(item)).map((item) => `Waiting on you omits ${item}`),
  ]
}

export const scoreFooter = (output, { test }) => {
  const { facts, expected } = test.metadata
  const text = String(output ?? '').trim()
  const rows = tableRows(text)
  const given = new Set((facts.match(urls) ?? []).map(trimUrl))
  // A commit link built from a repository and SHA in the facts is sound.
  const known = (url) => {
    const [, repo, sha] = url.match(/^(.*)\/commit\/([0-9a-f]+)$/u) ?? []
    return given.has(url) || Boolean(repo && facts.includes(`${repo}/`) && facts.includes(sha))
  }
  const problems = [
    ...(text.startsWith('## Current state') ? [] : ['does not start with the heading']),
    ...(/^## Current state\n+\*\*Goal:\*\* .*\*\*Progress:\*\*/u.test(text) ? [] : ['no goal line first']),
    ...rowProblems({ rows, expected: expected.rows }),
    ...countProblems({ rows, expected }),
    ...rows.filter(([item]) => targets(item).length === 0).map(([item]) => `no link in Item "${item}"`),
    ...rows.flat().filter((cell) => words(cell) > maxCellWords).map((cell) => `${words(cell)}-word cell`),
    ...(text.match(urls) ?? []).map(trimUrl).filter((url) => !known(url)).map((url) => `unknown link ${url}`),
    ...waitingProblems({ text, waiting: expected.waiting }),
    ...(new RegExp(`^\\*\\*Ready to close:\\*\\* ${expected.ready}\\b`, 'u').test(text.split('\n').at(-1)) ? [] : [`last line is not Ready to close: ${expected.ready}`]),
  ]
  const pass = problems.length === 0
  return { pass, score: Number(pass), reason: pass ? 'usable' : problems.join('; ') }
}
