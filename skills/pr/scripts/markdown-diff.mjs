#!/usr/bin/env node
// Writes a page that shows a branch's Markdown changes as formatted text, like tracked changes.
// Blocks are matched first, then words inside each changed block. Whatever marks could
// misstate shows as a line diff instead.
// Usage: node markdown-diff.mjs --out <file> [--base <ref>] [--head <ref>] [--title <text>] [--url <pr>] [path...]
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { posix } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const fence = /^\s*(`{3,}|~{3,})/u
const marker = /^(\s*)(#{1,6}\s+|(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?|>\s?)/u
const tableRow = /^\s*\|/u
const rule = /^\s*([-*_])(?:\s*\1){2,}\s*$/u
const underline = /^\s*(?:=+|-+)\s*$/u
const indentOf = (line) => line.match(/^\s*/u)[0].replaceAll('\t', '    ').length
const codeSpan = '(?<!`)(`+)(?!`)(?:.*?[^`])\\1(?!`)'
const isItem = (prefix) => /^(?:[-*+]|\d)/u.test(prefix)
// Bullets and numbers render the same whichever character or number the source uses.
const samePrefix = (prefix) => prefix.trim().replace(/^[*+]/u, '-').replace(/^\d+[.)]/u, '1.')
const joinLines = (lines) => lines.map((line, index) => (index === lines.length - 1 ? line.trim() : line.trim().replace(/\\$/u, '') + (/(?: {2}|\\)$/u.test(line) ? '<br>' : ' '))).join('')

// Fences, front matter, raw HTML, link definitions and indented code are `raw`: they show as line diffs.
const rawBlockEnd = (lines, start, base) => {
  const line = lines[start]
  const open = line.match(fence)?.[1]
  let end = start + 1
  if (open) {
    while (end < lines.length && !(lines[end].trim().startsWith(open) && lines[end].trim().replaceAll(open[0], '') === '')) end += 1
    return end + 1
  }
  if (rule.test(line)) return end
  const indentedCode = indentOf(line) >= base + 4 && (start === 0 || lines[start - 1].trim() === '')
  if (!indentedCode && !/^\s*(?:<[a-z/!?]|\[[^\]]+\]:)/iu.test(line)) return start
  const least = indentedCode ? base + 4 : base
  while (end < lines.length && lines[end].trim() !== '' && indentOf(lines[end]) >= least) end += 1
  return end
}

const parseBlocks = (markdown) => {
  const lines = markdown.replaceAll('\r\n', '\n').split('\n')
  const blocks = []
  let parents = []
  const push = (kind, source, prefix = '') => {
    const parent = parents.at(-1)
    const block = { line: start + 1, kind, source, prefix, parent, base: parent?.contentIndent ?? 0, key: [kind, samePrefix(prefix), source].join('\0') }
    blocks.push(block)
    return block
  }
  let start = 0
  let index = lines[0] === '---' && lines.indexOf('---', 1) > 0 ? lines.indexOf('---', 1) + 1 : 0
  if (index > 0) push('raw', lines.slice(0, index).join('\n'))
  while (index < lines.length) {
    start = index
    const line = lines[start]
    if (line.trim() === '') {
      index += 1
      continue
    }
    const indent = indentOf(line)
    parents = parents.filter((parent) => indent >= parent.contentIndent)
    const prefix = line.match(marker)?.[2] ?? ''
    index = rawBlockEnd(lines, start, parents.at(-1)?.contentIndent ?? 0)
    if (index > start) {
      push('raw', lines.slice(start, index).join('\n'))
    } else if (tableRow.test(line)) {
      while (index < lines.length && tableRow.test(lines[index])) index += 1
      push('table', lines.slice(start, index).join('\n'))
    } else if (prefix.startsWith('#')) {
      index += 1
      push('text', line.replace(marker, '').trim(), prefix)
    } else {
      const quote = prefix.startsWith('>')
      index += 1
      // Text starts after the marker's spaces; five or more mean one space and indented code.
      const [, bullet = '', spaces = ''] = isItem(prefix) ? prefix.match(/^(\S+)(\s+)/u) : []
      const contentIndent = bullet ? indent + bullet.length + (spaces.length > 4 ? 1 : spaces.length) : parents.at(-1)?.contentIndent ?? 0
      // Of the numbers, only 1 can start a list in the middle of a paragraph. A wrapped "step\n3." is text.
      const wrapsNumber = (item) => /^\s*(?!1[.)])\d+[.)]\s/u.test(item) && indentOf(item) >= contentIndent
      // A line of dashes or equals signs under a paragraph makes it a heading.
      const isUnderline = (item) => !quote && underline.test(item) && indentOf(item) >= contentIndent
      while (index < lines.length && lines[index].trim() !== '' && !fence.test(lines[index]) && !tableRow.test(lines[index])
        && !rule.test(lines[index]) && !isUnderline(lines[index])
        && (!marker.test(lines[index]) || wrapsNumber(lines[index]) || (quote && lines[index].trim().startsWith('>')))) index += 1
      const underlined = isUnderline(lines[index] ?? '')
      if (underlined) index += 1
      // A list item that opens with such a heading stays whole, with everything inside it.
      if (underlined && bullet) {
        while (index < lines.length && (lines[index].trim() === '' || indentOf(lines[index]) >= contentIndent)) index += 1
        while (lines[index - 1].trim() === '') index -= 1
      }
      const text = lines.slice(start, index).map((item, offset) => (quote ? item.replace(/^\s*>\s?/u, '') : offset === 0 ? item.replace(marker, '') : item))
      // A quote that holds more than one paragraph of text has a structure that joining would lose.
      // Inside a code span, a line's trailing spaces or backslash are code, which joining would change.
      const lineEndInCode = [...text.join('\n').matchAll(new RegExp(codeSpan, 'gsu'))].some(([span]) => /(?: {2}|\\)\n/u.test(span))
      if (underlined || lineEndInCode || (quote && text.some((item) => marker.test(item) || item.trim() === '' || item.startsWith('[!')))) push('raw', lines.slice(start, index).join('\n'))
      else {
        const block = push('text', joinLines(text), prefix)
        if (isItem(prefix)) {
          block.contentIndent = contentIndent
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

// A document's own comments, folds and marks must not hide text or look like this script's marks.
const escapeTags = (text) => outsideCode(text, (part) => part.replace(/<(?=!--|\/?(?:details|summary|ins|del)\b)/giu, '&lt;'))

const mark = (tag, text) => (text.trim() === '' ? text : text.replace(/^(\s*)(.*?)(\s*)$/su, `$1<${tag}>$2</${tag}>$3`))

const wordRuns = (before, after, emit) => {
  const steps = align(tokenize(before), tokenize(after), same)
  let removed = ''
  let added = ''
  const flush = () => {
    if (removed || added) emit(removed, added)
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
      emit(run.join(''), run.join(''))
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
}

const diffWords = (before, after) => {
  let output = ''
  wordRuns(before, after, (removed, added) => {
    output += removed === added ? removed : mark('del', removed) + (removed.trim() && added.trim() && !/\s$/u.test(removed) ? ' ' : '') + mark('ins', added)
  })
  return output
}

const splitWords = (before, after) => {
  let left = ''
  let right = ''
  wordRuns(before, after, (old, next) => {
    left += old === next ? prose(old) : mark('del', prose(old))
    right += old === next ? prose(next) : mark('ins', prose(next))
  })
  return [left, right]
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
    .map(({ before: left, after: right }) => (left === right ? right : left === undefined ? markRow('ins', right) : right === undefined ? markRow('del', left) : diffRow(left, right)))
  const output = [diffRow(oldHead, head), rule, ...body].join('\n')
  return /<(?:ins|del)>/u.test(output) ? output : ''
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
  const sources = [before, after].filter(Boolean).map(({ source }) => escapeTags(source))
  if (block.kind === 'raw' || sources.some(unclearCode)) return undefined
  if (sources.length === 1) return block.kind === 'table' ? wholeTable(after ? 'ins' : 'del', sources[0]) : mark(after ? 'ins' : 'del', sources[0])
  if (sources.some(unclearMarkup)) return undefined
  return block.kind === 'table' ? diffTable(...sources) : diffWords(...sources)
}

// A changed marker has no words to show.
const structureNote = ({ before, after }) => {
  if (!before || !after || samePrefix(before.prefix) === samePrefix(after.prefix)) return ''
  return ` <sub>(was ${before.prefix.trim() ? `\`${before.prefix.trim()}\`` : 'plain text'})</sub>`
}

const absoluteLinks = (text, { path, blobUrl }) => (blobUrl
  ? outsideCode(text, (part) => part.replace(/(\]\()(?![a-z][a-z\d+.-]*:|\/\/|#)([^)\s]+)/giu, (_, open, target) => `${open}${blobUrl}/${posix.normalize(target.startsWith('/') ? target.slice(1) : posix.join(posix.dirname(path), target))}`))
  : text)

const unchanged = ({ kind, source }) => (kind !== 'raw' ? escapeTags(source) : source.startsWith('---\n') ? `\`\`\`yaml\n${source}\n\`\`\`` : source)

const indentLines = (text, spaces) => text.split('\n').map((line) => line && spaces + line).join('\n')
const dedent = (text, base) => text.split('\n').map((line) => line.slice(Math.min(base, line.match(/^ */u)[0].length))).join('\n')

const alignBlocks = (before, after) => align(before, after, (left, right) => {
  if (left.key === right.key) return 2
  const score = left.kind === right.kind ? similarity(left.source, right.source) : 0
  return score >= 0.4 ? score : 0
})

/** The whole document as Markdown with its changes marked, or '' when no text or structure changed. */
export const diffMarkdown = (before, after, { path = '', blobUrl, changes } = {}) => {
  const [oldBlocks, newBlocks] = [parseBlocks(before), parseBlocks(after)]
  const inside = (blocks, parent) => blocks.filter((block) => block.parent === parent)
  let output = ''
  let changed = false
  let afterItem = false
  const show = (step) => {
    const block = step.after ?? step.before
    const change = step.before?.key === step.after?.key ? '' : formatChange(step)
    changes?.push({ ...step, changed: change !== '' })
    if (change !== '') changed = true
    if (change === undefined) {
      const lines = (side) => side && `${side.prefix}${side.source}`
      return diffLines(lines(step.before), lines(step.after))
    }
    if (change === '' && block.kind === 'raw') return dedent(unchanged(block), block.base)
    return `${absoluteLinks(change || dedent(unchanged(block), block.base), { path, blobUrl })}${structureNote(step)}`
  }
  // Items inside a list item pair only with items inside its counterpart, so text never looks unchanged under another parent.
  const walk = (oldSiblings, newSiblings, indent) => {
    for (const step of alignBlocks(oldSiblings, newSiblings)) {
      const block = step.after ?? step.before
      const item = isItem(block.prefix)
      const prefix = item ? `${block.prefix.trim()} ` : block.prefix
      const text = show(step)
      const childIndent = item ? indent + ' '.repeat(block.prefix.match(/^\S+/u)[0].length + 1) : indent
      const shown = item ? prefix + indentLines(text, childIndent).slice(childIndent.length) : indentLines(text.startsWith('```') || block.kind !== 'text' ? text : prefix + text, indent)
      output += `${output && (item && afterItem ? '\n' : '\n\n')}${item ? indent : ''}${shown}`
      afterItem = item
      walk(step.before ? inside(oldBlocks, step.before) : [], step.after ? inside(newBlocks, step.after) : [], childIndent)
    }
  }
  walk(inside(oldBlocks), inside(newBlocks), '')
  return changed ? output : ''
}

const escapeHtml = (text) => text.replace(/[&<>"]/gu, (character) => `&#${character.codePointAt(0)};`)

// GitHub renders the Markdown and removes scripts.
const renderHtml = (markdown) => execFileSync('gh', ['api', 'markdown', '--input', '-'], { encoding: 'utf8', input: JSON.stringify({ text: markdown, mode: 'markdown' }), maxBuffer: 1 << 28 })

// The page cannot load remote images, so it names each one and its file.
const nameImages = (html, blobUrl) => html.replace(/<img\b[^>]*>/gu, (image) => {
  const attribute = (name) => image.match(new RegExp(`\\s${name}="([^"]*)"`, 'u'))?.[1]
  const source = attribute('data-canonical-src') ?? attribute('src') ?? ''
  return `[Image: ${[attribute('alt'), source.replace(`${blobUrl}/`, '')].filter(Boolean).join(', ')}]`
})

const voidTags = new Set(['br', 'col', 'hr', 'img', 'input', 'source', 'wbr'])

// Every element of rendered HTML with its position and parent, or undefined when the tags do not pair up.
const findElements = (html) => {
  const elements = []
  let parent
  for (const match of html.matchAll(/<(\/?)([a-z][\w-]*)(?:"[^"]*"|'[^']*'|[^"'>])*>/giu)) {
    const tag = match[2].toLowerCase()
    const end = match.index + match[0].length
    if (!match[1]) {
      const element = { tag, open: match[0], start: match.index, end, parent }
      elements.push(element)
      if (!voidTags.has(tag)) parent = element
    } else {
      if (parent?.tag !== tag) return undefined
      parent.end = end
      parent = parent.parent
    }
  }
  return parent ? undefined : elements
}

const changedText = /<(?:ins|del)>/u
const changedBlock = /<(?:ins|del|sub)>|class="[^"]*\bpl-(?:mi1|md)\b/u
const foldToggle = (count, unit) => `<label><input type="checkbox">Show ${count} unchanged ${unit}</label>`

// Folds what did not change. Checkboxes and CSS do it, because GitHub does not run scripts in a pull request artifact.
const foldUnchanged = (html, isDiff) => {
  const elements = findElements(html)
  // Without a reliable structure, show everything.
  if (!elements) return html.replace(/<details\b(?![^>]*\sopen\b)/giu, '<details open')
  const source = ({ start, end }) => html.slice(start, end)
  const childrenOf = (parent) => elements.filter((element) => element.parent === parent)
  const inserts = []
  const insert = (at, order, text) => inserts.push({ at, order, text })
  // Calls fold with each run of two or more unchanged elements; folding one saves nothing.
  const foldRuns = (items, isChanged, fold, keepLast = () => false) => {
    let run = []
    const close = (beforeChange) => {
      if (beforeChange && run.length > 0 && keepLast(run.at(-1))) run.pop()
      if (run.length > 1) fold(run)
      run = []
    }
    for (const item of items) {
      if (isChanged(item)) close(true)
      else run.push(item)
    }
    close(false)
  }
  for (const element of elements) {
    if (element.tag === 'table') {
      insert(element.start, 2, '<div class="scroll" tabindex="0">')
      insert(element.end, -2, '</div>')
    }
    // A change inside the document's own closed section must be visible.
    if (element.tag === 'details' && !/\sopen\b/u.test(element.open) && changedBlock.test(source(element))) insert(element.start + '<details'.length, 0, ' open')
  }
  if (isDiff) {
    foldRuns(childrenOf(undefined), (block) => changedBlock.test(source(block)), (run) => {
      insert(run[0].start, 1, `<div class="toggle">${foldToggle(run.length, 'blocks')}</div><div class="fold">`)
      insert(run.at(-1).end, -1, '</div>')
      // The heading right above a change stays visible, so the change has its place.
    }, ({ tag, open }) => /^h[1-6]$/u.test(tag) || open.includes('markdown-heading'))
    // A changed table shows its header and changed rows.
    for (const body of elements.filter(({ tag, parent }) => tag === 'tbody' && changedText.test(source(parent)))) {
      foldRuns(childrenOf(body), (row) => changedText.test(source(row)), (run) => {
        insert(run[0].start, 1, `</tbody><tbody class="toggle"><tr><td colspan="${childrenOf(run[0]).length}">${foldToggle(run.length, 'rows')}</td></tr></tbody><tbody class="fold">`)
        insert(run.at(-1).end, -1, '</tbody><tbody>')
      })
    }
  }
  let output = ''
  let from = 0
  for (const { at, text } of inserts.sort((left, right) => left.at - right.at || left.order - right.order)) {
    output += html.slice(from, at) + text
    from = at
  }
  return output + html.slice(from)
}

const countWords = (text = '') => text.match(/\S+/gu)?.length ?? 0
const number = (n) => n.toLocaleString('en-US')
const delta = (n) => n > 0 ? '+' + number(n) : number(n)
const totals = (from, to) => `${number(from)} → ${number(to)} words`

// Escape source first. Only restore the breaks inserted by joinLines outside code.
const inlineCode = (text) => text.replace(/`([^`]+)`|&#60;br&#62;/gu, (_, code) => code ? `<code>${code}</code>` : '<br>')
const prose = (text) => escapeHtml(text).replace(/`([^`]+)`|\*\*([^*]+)\*\*|&#60;br&#62;/gu,
  (part, _, bold) => bold ? `<strong>${inlineCode(bold)}</strong>` : inlineCode(part))

const splitLines = (before, after) => {
  const steps = align(before.split('\n'), after.split('\n'), same)
  const side = (key, tag) => steps.filter((step) => step[key] !== undefined).map((step) => {
    const line = escapeHtml(step[key])
    return step.before === step.after ? line : `<${tag}>${line}</${tag}>`
  }).join('\n')
  return [side('before', 'del'), side('after', 'ins')]
}

const passage = (item, label, text) => {
  const parents = []
  for (let parent = item.parent; parent; parent = parent.parent) parents.unshift(prose(parent.source))
  const context = parents.length ? `<div class="context">${parents.join(' › ')}</div>` : ''
  const body = item.kind === 'text' ? escapeHtml(item.prefix) + (text ?? prose(item.source)) : `<pre>${text ?? escapeHtml(item.source)}</pre>`
  return `<div class="caption">${label}<span>L${item.line}</span></div>${context}${body}`
}

// Keep adjacent removals and insertions in one row even when the passages
// were rewritten too heavily for a word match. Never pair across unchanged text.
const comparison = (changes) => {
  let heading
  let html = ''
  let left = ''
  let right = ''
  const flush = () => {
    if (!left && !right) return
    if (heading) html += `<h3>${prose(heading)}</h3>`
    heading = undefined
    html += `<div class="pair"><div class="side del">${left || '<span class="absent">Added</span>'}</div><div class="side ins">${right || '<span class="absent">Removed</span>'}</div></div>\n`
    left = ''
    right = ''
  }
  for (const { before, after, changed } of changes) {
    const block = after ?? before
    if (!changed || (before && after) || (heading && block.prefix.startsWith('#'))) flush()
    if (block.prefix.startsWith('#')) heading = changed ? undefined : block.source
    if (!changed) continue
    const split = block.kind === 'text' ? splitWords : splitLines
    const words = before && after ? split(before.source, after.source) : []
    if (before) left += passage(before, '− Before', words[0])
    if (after) right += passage(after, '+ After', words[1])
    if (before && after) flush()
  }
  flush()
  return html
}

export const renderPage = (files, { title, url }, render = renderHtml) => {
  const sections = files.map(({ path, before, after, blobUrl }) => {
    const changes = []
    const markdown = before === undefined ? after.replace(/^---\n[\s\S]*?\n---\n/u, '') : diffMarkdown(before, after ?? '', { path, blobUrl, changes })
    if (!markdown) return undefined
    const html = foldUnchanged(nameImages(render(markdown), blobUrl), before !== undefined)
    const note = after === undefined ? 'Deleted' : before === undefined ? 'New file' : ''
    return {
      path, note, html, link: after !== undefined && blobUrl && `${blobUrl}/${path}`,
      from: countWords(before), to: countWords(after), pairs: note ? '' : comparison(changes),
    }
  }).filter(Boolean)
  if (sections.length === 0) return ''
  const sum = (field) => sections.reduce((total, section) => total + section[field], 0)
  const largest = Math.max(1, ...sections.map(({ from, to }) => Math.abs(to - from)))
  const values = {
    title: escapeHtml(title),
    lede: `${sections.length} Markdown file${sections.length === 1 ? '' : 's'} · ${totals(sum('from'), sum('to'))}${url ? ` · <a href="${escapeHtml(url)}">Open the pull request</a>` : ''}`,
    modes: sections.some(({ pairs }) => pairs) ? `<div class="modes" role="radiogroup" aria-label="View">
      <label><input type="radio" name="view" id="compare" checked>Compare</label>
      <label><input type="radio" name="view" id="inline">Inline</label>
    </div>` : '',
    unfold: sections.some(({ html }) => html.includes('class="fold"')) ? '<label class="unfold"><input type="checkbox" id="unfold">Show full files</label>' : '',
    files: sections.map(({ path, from, to }, index) => `<li><a href="#file-${index + 1}"><span>${escapeHtml(path)}</span><b>${delta(to - from)}</b><i style="width:${100 * Math.abs(to - from) / largest}%"></i></a></li>`).join(''),
    articles: sections.map(({ path, from, to, note, html, link, pairs }, index) => {
      const name = link ? `<a href="${escapeHtml(link)}">${escapeHtml(path)}</a>` : escapeHtml(path)
      return `<article id="file-${index + 1}" tabindex="-1"><h2><small>${totals(from, to)}</small>${name}${note && `<span>${note}</span>`}</h2><div class="doc">${html}</div>${pairs && `<div class="comparison">${pairs}</div>`}</article>`
    }).join('\n'),
  }
  // GitHub shows the page in a sandboxed frame, where another site would replace the page with an error.
  return readFileSync(new URL('../assets/markdown-diff.html', import.meta.url), 'utf8').replace(/\{\{(\w+)\}\}/gu, (_, name) => values[name])
    .replace(/<a (?=[^>]*\bhref="https?:)/gu, '<a target="_blank" rel="noopener" ')
}

const main = () => {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { out: { type: 'string' }, base: { type: 'string', default: 'origin/main' }, head: { type: 'string', default: 'HEAD' }, title: { type: 'string', default: 'Markdown changes' }, url: { type: 'string' } },
  })
  if (!values.out) throw new Error('Pass --out <file> for the page')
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
  const page = renderPage(files, values)
  if (page) writeFileSync(values.out, page)
  console.log(page ? `Wrote ${values.out}` : 'No Markdown text changed; no page written')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
