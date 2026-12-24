#!/usr/bin/env node
// Prints a collapsed, formatted diff of a branch's Markdown changes for a PR description.
// Blocks are matched first, then words inside each changed block, so the result reads as
// a document: removed text is struck through and added text is underlined.
// Usage: node markdown-diff.mjs [--base <ref>] [--head <ref>] [--max-chars <n>] [path...]
import { execFileSync } from 'node:child_process'
import { posix } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

// Fences, front matter, raw HTML and indented code have no words to mark up, so they show as line diffs.
const fence = /^\s*(`{3,}|~{3,})/u
const marker = /^(\s*)(#{1,6}\s+|(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?|>\s?)/u
const tableRow = /^\s*\|/u

const parseBlocks = (markdown) => {
  const lines = markdown.replaceAll('\r\n', '\n').split('\n')
  const blocks = []
  let heading = ''
  const push = (kind, source, prefix = '') => blocks.push({ kind, source, prefix, heading, key: `${kind}\0${prefix.trim()}\0${source}` })
  let index = 0
  const takeWhile = (matches) => {
    const start = index
    while (index < lines.length && matches(lines[index])) index += 1
    return lines.slice(start, index).join('\n')
  }
  if (lines[0] === '---' && lines.indexOf('---', 1) > 0) {
    index = lines.indexOf('---', 1) + 1
    push('raw', lines.slice(0, index).join('\n'))
  }
  while (index < lines.length) {
    const line = lines[index]
    const open = line.match(fence)?.[1]
    if (line.trim() === '') {
      index += 1
    } else if (open) {
      const start = index
      index += 1
      while (index < lines.length && !(lines[index].trim().startsWith(open) && lines[index].trim().replaceAll(open[0], '') === '')) index += 1
      index += 1
      push('raw', lines.slice(start, index).join('\n'))
    } else if (/^\s*<(?:[a-z/!?])/iu.test(line) || (/^(?: {4}|\t)/u.test(line) && !marker.test(line) && (index === 0 || lines[index - 1].trim() === ''))) {
      push('raw', takeWhile((text) => text.trim() !== ''))
    } else if (tableRow.test(line)) {
      push('table', takeWhile((text) => tableRow.test(text)))
    } else {
      const prefix = line.match(marker)?.[2] ?? ''
      const text = [line.replace(marker, '').trim()]
      index += 1
      if (prefix.startsWith('#')) {
        heading = text[0]
      } else {
        // GitHub shows a line break inside a description's paragraph, so join wrapped lines.
        while (index < lines.length && lines[index].trim() !== '' && !fence.test(lines[index]) && !tableRow.test(lines[index])
          && (!marker.test(lines[index]) || (prefix.startsWith('>') && lines[index].trim().startsWith('>')))) {
          text.push(lines[index].replace(prefix.startsWith('>') ? /^\s*>\s?/u : /^\s+/u, '').trim())
          index += 1
        }
      }
      push('text', text.join(' '), prefix)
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

// Code spans, bold text and links stay whole, so a mark never splits their Markdown.
const tokenize = (text) => text.match(/\s+|(?:(`+)(?:(?!\1).)+\1|\*\*(?:(?!\*\*).)+\*\*|!?\[[^\]]*\]\([^)]*\)|<[^>\s][^>]*>|\S)+/gu) ?? []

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
const neutralize = (text) => text.split(/(`+[^`]*`+)/u).map((part, index) => (index % 2 === 1 ? part : part
  .replace(/@(?=[\w-])/gu, '@&#8203;')
  .replace(/(^|[^&\w/])((?:[\w.-]+\/[\w.-]+)?#)(?=\d)/gu, '$1$2&#8203;')
  .replace(/\bGH-(?=\d)/gu, 'GH-&#8203;')
  .replace(/\b((?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s+)(?=\[?https?:)/giu, '$1&#8203;')
  .replace(/<(?=!--|\/?(?:details|summary|ins|del)\b)/giu, '&lt;'))).join('')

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
  if (!rule || !oldRule || cells(oldHead).length !== cells(head).length) return undefined
  const diffRow = (left, right) => row(cells(right).map((cell, index) => diffWords(cells(left)[index] ?? '', cell)))
  const body = align(oldRows, rows, (left, right) => (left === right ? 2 : cells(left)[0] === cells(right)[0] ? 1.5 : Math.max(0, similarity(left, right) - 0.4)))
    .filter(({ before: left, after: right }) => left !== right)
    .map(({ before: left, after: right }) => (left === undefined ? markRow('ins', right) : right === undefined ? markRow('del', left) : diffRow(left, right)))
  return [diffRow(oldHead, head), rule, ...body].join('\n')
}

const wholeTable = (tag, source) => {
  const [head, rule, ...rows] = source.split('\n')
  return [markRow(tag, head), rule ?? '', ...rows.map((text) => markRow(tag, text))].join('\n')
}

const diffLines = (before, after) => {
  const lines = align(before?.split('\n') ?? [], after?.split('\n') ?? [], same)
    .map((step) => (step.before === step.after ? ` ${step.after}` : step.after === undefined ? `-${step.before}` : `+${step.after}`))
  const longest = Math.max(2, ...lines.flatMap((line) => line.match(/`+/gu) ?? []).map((ticks) => ticks.length))
  const ticks = '`'.repeat(longest + 1)
  return `${ticks}diff\n${lines.join('\n')}\n${ticks}`
}

const renderChange = ({ before, after }) => {
  const block = after ?? before
  if (block.kind === 'raw') return diffLines(before?.source, after?.source)
  const old = before && neutralize(before.source)
  const current = after && neutralize(after.source)
  if (block.kind === 'table') {
    const paired = before && after ? diffTable(old, current) : undefined
    return paired ?? [before && wholeTable('del', old), after && wholeTable('ins', current)].filter(Boolean).join('\n\n')
  }
  const text = before && after ? diffWords(old, current) : mark(after ? 'ins' : 'del', current ?? old)
  // A changed marker, such as a new heading level, has no words to show.
  const oldPrefix = before?.prefix.trim()
  const note = before && after && oldPrefix !== after.prefix.trim() && !/^\d/u.test(after.prefix) ? ` <sub>(was ${oldPrefix ? `\`${oldPrefix}\`` : 'plain text'})</sub>` : ''
  return `${block.prefix}${text}${note}`
}

const absoluteLinks = (text, { path, blobUrl }) => (blobUrl
  ? text.replace(/(\]\()(?![a-z][a-z\d+.-]*:|\/\/|#)([^)\s]+)/giu, (_, open, target) => `${open}${blobUrl}/${posix.normalize(target.startsWith('/') ? target.slice(1) : posix.join(posix.dirname(path), target))}`)
  : text)

/** The changed blocks of one document, each group under the heading it belongs to. */
export const diffMarkdown = (before, after, { path = '', blobUrl } = {}) => {
  const steps = align(parseBlocks(before), parseBlocks(after), (left, right) => {
    if (left.key === right.key) return 2
    const score = left.kind === right.kind ? similarity(left.source, right.source) : 0
    return score >= 0.4 ? score : 0
  })
  const groups = []
  for (const step of steps) {
    if (step.before?.key === step.after?.key) continue
    const block = step.after ?? step.before
    const isHeading = block.prefix.startsWith('#')
    if (isHeading || groups.at(-1)?.heading !== block.heading) groups.push({ heading: block.heading, isHeading, parts: [] })
    const rendered = renderChange(step)
    const { parts } = groups.at(-1)
    const part = { text: block.kind === 'raw' ? rendered : absoluteLinks(rendered, { path, blobUrl }), isItem: /^(?:[-*+]|\d)/u.test(block.prefix) }
    if (part.isItem && parts.at(-1)?.isItem) parts.at(-1).text += `\n${part.text}`
    else parts.push(part)
  }
  return groups.map(({ heading, isHeading, parts }) => [...heading && !isHeading ? [`<sub>In “${neutralize(heading)}”</sub>`] : [], ...parts.map(({ text }) => text)].join('\n\n'))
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
