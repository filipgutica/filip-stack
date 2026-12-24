#!/usr/bin/env node
// Prints a collapsed, formatted diff of a branch's Markdown changes for a PR description.
// Blocks are matched first, then words inside each changed block, so the result reads as
// a document: removed text is struck through and added text is underlined.
// Usage: node markdown-diff.mjs [--base <ref>] [--head <ref>] [--max-chars <n>] [path...]
import { execFileSync } from 'node:child_process'
import { posix } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const fence = /^\s*(`{3,}|~{3,})/u
const marker = /^(\s*)(#{1,6}\s+|(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?|>\s?)/u
const tableRow = /^\s*\|/u
const codeSpan = '(?<!`)(`+)(?!`)(?:.*?[^`])\\1(?!`)'
const isItem = (prefix) => /^(?:[-*+]|\d)/u.test(prefix)
// Bullets and numbers render the same whichever character or number the source uses.
const samePrefix = (prefix) => prefix.trim().replace(/^[*+]/u, '-').replace(/^\d+[.)]/u, '1.')
const joinLines = (lines) => lines.map((line, index) => (index === lines.length - 1 ? line.trim() : line.trim().replace(/\\$/u, '') + (/(?: {2}|\\)$/u.test(line) ? '<br>' : ' '))).join('')

// Fences, front matter, raw HTML, link definitions and indented code are `raw`: they show as line diffs.
const rawBlockEnd = (lines, start) => {
  const line = lines[start]
  const open = line.match(fence)?.[1]
  let end = start + 1
  if (open) {
    while (end < lines.length && !(lines[end].trim().startsWith(open) && lines[end].trim().replaceAll(open[0], '') === '')) end += 1
    return end + 1
  }
  const indentedCode = /^(?: {4}|\t)/u.test(line) && !marker.test(line) && (start === 0 || lines[start - 1].trim() === '')
  if (!indentedCode && !/^\s*(?:<[a-z/!?]|\[[^\]]+\]:)/iu.test(line)) return start
  while (end < lines.length && lines[end].trim() !== '') end += 1
  return end
}

const parseBlocks = (markdown) => {
  const lines = markdown.replaceAll('\r\n', '\n').split('\n')
  const blocks = []
  let heading = ''
  let parents = []
  const push = (kind, source, prefix = '') => {
    const block = { kind, source, prefix, heading, parents, key: [kind, parents.length, samePrefix(prefix), source].join('\0') }
    blocks.push(block)
    return block
  }
  let index = lines[0] === '---' && lines.indexOf('---', 1) > 0 ? lines.indexOf('---', 1) + 1 : 0
  if (index > 0) push('raw', lines.slice(0, index).join('\n'))
  while (index < lines.length) {
    const start = index
    const line = lines[start]
    if (line.trim() === '') {
      index += 1
      continue
    }
    const indent = line.match(/^\s*/u)[0].replaceAll('\t', '    ').length
    parents = parents.filter((parent) => indent >= parent.contentIndent)
    const prefix = line.match(marker)?.[2] ?? ''
    index = parents.length > 0 && !fence.test(line) ? start : rawBlockEnd(lines, start)
    if (index > start) {
      push('raw', lines.slice(start, index).join('\n'))
    } else if (tableRow.test(line)) {
      while (index < lines.length && tableRow.test(lines[index])) index += 1
      push('table', lines.slice(start, index).join('\n'))
    } else if (prefix.startsWith('#')) {
      index += 1
      heading = line.replace(marker, '').trim()
      push('text', heading, prefix)
    } else {
      const quote = prefix.startsWith('>')
      index += 1
      while (index < lines.length && lines[index].trim() !== '' && !fence.test(lines[index]) && !tableRow.test(lines[index])
        && (!marker.test(lines[index]) || (quote && lines[index].trim().startsWith('>')))) index += 1
      const text = lines.slice(start, index).map((item, offset) => (quote ? item.replace(/^\s*>\s?/u, '') : offset === 0 ? item.replace(marker, '') : item))
      // A quote that holds more than one paragraph of text has a structure that joining would lose.
      // Inside a code span, a line's trailing spaces or backslash are code, which joining would change.
      const lineEndInCode = [...text.join('\n').matchAll(new RegExp(codeSpan, 'gsu'))].some(([span]) => /(?: {2}|\\)\n/u.test(span))
      if (lineEndInCode || (quote && text.some((item) => marker.test(item) || item.trim() === '' || item.startsWith('[!')))) push('raw', lines.slice(start, index).join('\n'))
      else {
        const block = push('text', joinLines(text), prefix)
        if (isItem(prefix)) {
          // Text starts after the marker's spaces; five or more mean one space and indented code.
          const [, bullet, spaces] = prefix.match(/^(\S+)(\s+)/u)
          block.contentIndent = indent + bullet.length + (spaces.length > 4 ? 1 : spaces.length)
          parents = [...parents, block]
        }
      }
    }
  }
  return blocks
}

// Pairs items of `a` and `b` in order for the highest total `score`; 0 means they cannot pair.
const align = (a, b, score) => {
  const scores = a.map((left) => b.map((right) => score(left, right)))
  const best = Array.from({ length: a.length + 1 }, () => new Float64Array(b.length + 1))
  for (let row = a.length - 1; row >= 0; row -= 1) {
    for (let column = b.length - 1; column >= 0; column -= 1) {
      const paired = scores[row][column] > 0 ? scores[row][column] + best[row + 1][column + 1] : 0
      best[row][column] = Math.max(paired, best[row + 1][column], best[row][column + 1])
    }
  }
  const steps = []
  let row = 0
  let column = 0
  while (row < a.length || column < b.length) {
    const canPair = row < a.length && column < b.length && scores[row][column] > 0
    if (canPair && best[row][column] === scores[row][column] + best[row + 1][column + 1]) {
      steps.push({ before: a[row], after: b[column] })
      row += 1
      column += 1
    } else if (column === b.length || (row < a.length && best[row][column] === best[row + 1][column])) {
      steps.push({ before: a[row] })
      row += 1
    } else {
      steps.push({ after: b[column] })
      column += 1
    }
  }
  return steps
}

const same = (left, right) => (left === right ? 1 : 0)

// Code spans, emphasis and links stay whole, so a mark never splits their Markdown.
const atom = `${codeSpan}|\\*\\*(?:(?!\\*\\*).)+\\*\\*|\\*[^*\\s](?:[^*]*[^*\\s])?\\*|(?<!\\w)_[^_\\s](?:[^_]*[^_\\s])?_(?!\\w)|~~(?:(?!~~).)+~~|!?\\[[^\\]]*\\](?:\\([^)]*\\)|\\[[^\\]]*\\])?|<[^>\\s][^>]*>`
const tokenize = (text) => text.match(new RegExp(`\\s+|(?:${atom}|\\S)+`, 'gu')) ?? []
const outsideCode = (text, change) => text.replace(new RegExp(`${codeSpan}|[^\`]+|\`+`, 'gu'), (part, ticks) => (ticks ? part : change(part)))

// Where code or markup starts and ends is unclear, a line diff is the only safe view.
const unclearCode = (text) => /\\`|<[a-z/][^>]*`/iu.test(text) || outsideCode(text, (part) => (part.startsWith('`') ? '\0' : part)).includes('\0')
const unclearMarkup = (text) => outsideCode(text, (part) => (/<\/[a-z]/iu.test(part) ? '\0' : part)).includes('\0')
  || /[*[\]]|~~|(?<!\w)_|_(?!\w)/u.test(text.replace(new RegExp(atom, 'gu'), ''))

const similarity = (before, after) => {
  const words = (text) => tokenize(text).filter((token) => token.trim() !== '')
  const a = words(before)
  const b = words(after)
  const remaining = [...b]
  const shared = a.filter((word) => {
    const found = remaining.indexOf(word)
    if (found >= 0) remaining.splice(found, 1)
    return found >= 0
  }).length
  return (2 * shared) / Math.max(1, a.length + b.length)
}

// A description acts on mentions, issue references and closing keywords, and the text around
// the diff must stay outside its tags. Code spans are inert, so they pass through.
const neutralize = (text) => outsideCode(text, (part) => part
  .replace(/@(?=[\w-])/gu, '@&#8203;')
  .replace(/(^|[^&\w/])((?:[\w.-]+\/[\w.-]+)?#)(?=\d)/gu, '$1$2&#8203;')
  .replace(/\bGH-(?=\d)/gu, 'GH-&#8203;')
  .replace(/\b((?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s+)(?=\[?https?:)/giu, '$1&#8203;')
  .replace(/<(?=!--|\/?(?:details|summary|ins|del)\b)/giu, '&lt;'))

const mark = (tag, text) => (text.trim() === '' ? text : text.replace(/^(\s*)(.*?)(\s*)$/su, `$1<${tag}>$2</${tag}>$3`))

const diffWords = (before, after) => {
  const steps = align(tokenize(before), tokenize(after), same)
  let output = ''
  let removed = ''
  let added = ''
  const flush = () => {
    output += mark('del', removed) + (removed.trim() && added.trim() && !/\s$/u.test(removed) ? ' ' : '') + mark('ins', added)
    removed = ''
    added = ''
  }
  const isSame = (step) => step.before !== undefined && step.after !== undefined
  for (let index = 0; index < steps.length;) {
    let end = index
    while (end < steps.length && isSame(steps[end])) end += 1
    const run = steps.slice(index, end).map((step) => step.after)
    // One or two unchanged words between two changes read better as part of one change.
    const joinsChanges = (removed || added) && end < steps.length && run.filter((token) => token.trim() !== '').length <= 2
    if (run.length > 0 && !joinsChanges) {
      flush()
      output += run.join('')
    } else {
      removed += run.join('')
      added += run.join('')
    }
    for (; end < steps.length && !isSame(steps[end]); end += 1) {
      removed += steps[end].before ?? ''
      added += steps[end].after ?? ''
    }
    index = end
  }
  flush()
  return output
}

const cells = (row) => row.trim().replace(/^\||\|$/gu, '').split(/(?<!\\)\|/u).map((cell) => cell.trim())
const row = (values) => `| ${values.join(' | ')} |`
const markRow = (tag, text) => row(cells(text).map((cell) => mark(tag, cell)))

const diffTable = (before, after) => {
  const [oldHead, oldRule, ...oldRows] = before.split('\n')
  const [head, rule, ...rows] = after.split('\n')
  const alignment = (text) => cells(text ?? '').map((cell) => cell.replace(/-+/u, '-')).join('|')
  const width = cells(head).length
  if (alignment(oldRule) !== alignment(rule) || [oldHead, ...oldRows, head, ...rows].some((text) => cells(text).length !== width)) return undefined
  const diffRow = (left, right) => row(cells(right).map((cell, index) => diffWords(cells(left)[index], cell)))
  const body = align(oldRows, rows, (left, right) => (left === right ? 2 : cells(left)[0] === cells(right)[0] ? 1.5 : Math.max(0, similarity(left, right) - 0.4)))
    .filter(({ before: left, after: right }) => left !== right)
    .map(({ before: left, after: right }) => (left === undefined ? markRow('ins', right) : right === undefined ? markRow('del', left) : diffRow(left, right)))
  return oldHead === head && body.length === 0 ? '' : [diffRow(oldHead, head), rule, ...body].join('\n')
}

const wholeTable = (tag, source) => {
  const [head, rule = '', ...rows] = source.split('\n')
  return [markRow(tag, head), rule, ...rows.map((text) => markRow(tag, text))].join('\n')
}

const diffLines = (before, after) => {
  const lines = align(before?.split('\n') ?? [], after?.split('\n') ?? [], same)
    .map((step) => (step.before === step.after ? ` ${step.after}` : step.after === undefined ? `-${step.before}` : `+${step.after}`))
  const longest = Math.max(2, ...lines.flatMap((line) => line.match(/`+/gu) ?? []).map((ticks) => ticks.length))
  const ticks = '`'.repeat(longest + 1)
  return `${ticks}diff\n${lines.join('\n')}\n${ticks}`
}

// The change as formatted text, or undefined when only a line diff shows it faithfully.
const formatChange = ({ before, after }) => {
  const block = after ?? before
  const sources = [before, after].filter(Boolean).map(({ source }) => neutralize(source))
  if (block.kind === 'raw' || sources.some(unclearCode)) return undefined
  if (sources.length === 1) return block.kind === 'table' ? wholeTable(after ? 'ins' : 'del', sources[0]) : mark(after ? 'ins' : 'del', sources[0])
  if (sources.some(unclearMarkup)) return undefined
  return block.kind === 'table' ? diffTable(...sources) : diffWords(...sources)
}

const itemIndent = (parents) => ' '.repeat(parents.reduce((total, { prefix }) => total + prefix.match(/^\S+/u)[0].length + 1, 0))
const itemPrefix = (prefix) => prefix.trim() && `${prefix.trim()} `

// A changed marker or list level has no words to show.
const structureNote = ({ before, after }) => {
  if (!before || !after) return ''
  const notes = [
    samePrefix(before.prefix) === samePrefix(after.prefix) ? '' : `was ${before.prefix.trim() ? `\`${before.prefix.trim()}\`` : 'plain text'}`,
    before.parents.length === after.parents.length ? '' : `was at list level ${before.parents.length + 1}`,
  ].filter(Boolean)
  return notes.length > 0 ? ` <sub>(${notes.join(', ')})</sub>` : ''
}

const absoluteLinks = (text, { path, blobUrl }) => (blobUrl
  ? outsideCode(text, (part) => part.replace(/(\]\()(?![a-z][a-z\d+.-]*:|\/\/|#)([^)\s]+)/giu, (_, open, target) => `${open}${blobUrl}/${posix.normalize(target.startsWith('/') ? target.slice(1) : posix.join(posix.dirname(path), target))}`))
  : text)

/** The changed blocks of one document, each group under the heading it belongs to. */
export const diffMarkdown = (before, after, { path = '', blobUrl } = {}) => {
  const steps = align(parseBlocks(before), parseBlocks(after), (left, right) => {
    if (left.key === right.key) return 2
    const score = left.kind === right.kind ? similarity(left.source, right.source) : 0
    return score >= 0.4 ? score : 0
  })
  const paired = new Map(steps.filter((step) => step.before && step.after).map((step) => [step.before, step.after]))
  const current = (block) => paired.get(block) ?? block
  const link = (text) => absoluteLinks(text, { path, blobUrl })
  const groups = []
  let shownPath = []
  for (const step of steps) {
    if (step.before?.key === step.after?.key) continue
    const block = step.after ?? step.before
    const formatted = formatChange(step)
    if (formatted === '') continue
    const isHeading = block.prefix.startsWith('#')
    if (isHeading || groups.at(-1)?.heading !== block.heading) {
      groups.push({ heading: block.heading, isHeading, parts: [] })
      shownPath = []
    }
    const { parts } = groups.at(-1)
    if (formatted === undefined || !isItem(block.prefix)) {
      const lines = (side) => side && (side.kind === 'text' ? `${itemIndent(side.parents)}${side.prefix}${side.source}` : side.source)
      parts.push(formatted === undefined ? diffLines(lines(step.before), lines(step.after)) : `${block.prefix}${link(formatted)}${structureNote(step)}`)
      shownPath = []
      continue
    }
    // A nested item needs its parents above it, unmarked, to keep its place in the list.
    const itemPath = [...block.parents.map(current), block]
    const shared = itemPath.findIndex((item, depth) => item !== shownPath[depth])
    const rows = itemPath.slice(shared).map((item, offset) => {
      const text = item === block ? `${link(formatted)}${structureNote(step)}` : link(neutralize(item.source))
      return `${itemIndent(itemPath.slice(0, shared + offset))}${itemPrefix(item.prefix)}${text}`
    }).join('\n')
    if (shownPath.length > 0) parts.push(`${parts.pop()}\n${rows}`)
    else parts.push(rows)
    shownPath = itemPath
  }
  return groups.map(({ heading, isHeading, parts }) => [...heading && !isHeading ? [`<sub>In “${neutralize(heading)}”</sub>`] : [], ...parts].join('\n\n'))
}

export const renderFiles = (files, { maxChars = 40000 } = {}) => {
  const sections = files.map(({ path, before, after, blobUrl }) => {
    if (before === undefined) return { path, note: `New file${blobUrl ? `: [read it](${blobUrl}/${path})` : ''}` }
    if (after === undefined) return { path, note: 'Deleted' }
    return { path, groups: diffMarkdown(before, after, { path, blobUrl }) }
  }).filter(({ note, groups }) => note || groups.length > 0)
  if (sections.length === 0) return ''
  const output = ['<details>', `<summary>Formatted Markdown changes (${sections.length} file${sections.length === 1 ? '' : 's'})</summary>`, '', '<del>Removed</del> · <ins>Added</ins> · unchanged parts are left out']
  let left = maxChars
  let omitted = 0
  for (const { path, note, groups } of sections) {
    output.push('', `**\`${path}\`**${note ? ` · ${note}` : ''}`)
    for (const group of groups ?? []) {
      left -= group.length
      if (left < 0) omitted += 1
      else output.push('', group)
    }
  }
  if (omitted > 0) output.push('', `_${omitted} more changed section${omitted === 1 ? '' : 's'} did not fit. See Files changed._`)
  return [...output, '', '</details>'].join('\n')
}

const main = () => {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { base: { type: 'string', default: 'origin/main' }, head: { type: 'string', default: 'HEAD' }, 'max-chars': { type: 'string', default: '40000' } },
  })
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] })
  const head = git('rev-parse', '--verify', `${values.head}^{commit}`).trim()
  const base = git('merge-base', values.base, head).trim()
  let remote = ''
  try {
    remote = git('remote', 'get-url', 'origin').trim()
  } catch {} // Without a remote, relative links stay as written.
  const repository = remote.match(/github\.com[:/](.+?)(?:\.git)?$/u)?.[1]
  const blobUrl = repository && `https://github.com/${repository}/blob/${head}`
  const fields = git('diff', '--name-status', '-z', '-M', base, head, '--', ...positionals.length > 0 ? positionals : ['*.md', '*.mdx', '*.markdown']).split('\0').filter(Boolean)
  const files = []
  while (fields.length > 0) {
    const status = fields.shift()
    const oldPath = fields.shift()
    const path = /^[RC]/u.test(status) ? fields.shift() : oldPath
    files.push({
      path,
      blobUrl,
      before: status === 'A' ? undefined : git('show', `${base}:${oldPath}`),
      after: status === 'D' ? undefined : git('show', `${head}:${path}`),
    })
  }
  const output = renderFiles(files, { maxChars: Number(values['max-chars']) })
  if (output) console.log(output)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
