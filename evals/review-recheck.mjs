import { readFileSync } from 'node:fs'

// Use the skill's brief, including its output contract. Only the replacement
// line changes across cases. The expected decision never enters the prompt.
export function recheckPrompt({ vars }) {
  const skill = readFileSync(new URL('../skills/review-loop/SKILL.md', import.meta.url), 'utf8')
  const [first, recheck] = [...skill.matchAll(/^```\n([\s\S]*?)\n```$/gmu)].map((match) => match[1])
  const brief = recheck
    .replace('<path>', 'self-contained fixture, all source below')
    .replace('<summary>', 'Clamp the number of rows to [0, limit]. Inputs are integers and limit is positive.')
    .replace('<results>', 'Existing tests pass for count = -1 and 1, limit = 10.')
    .replace('<open, disputed or fixed but unverified IDs, claims and evidence>', 'S1 rows.js:2 returned negative row counts. Verify the fix.')
    .replace('<changes since the last reviewed state, including untracked edits>', `
--- a/rows.js
+++ b/rows.js
@@ -1,4 +1,4 @@
 function rows(count, limit) {
-  return Math.min(limit, count)
+  ${vars.replacement}
 }
 function double(n) { return n + n + 1 }`)
  return [first.split('\n')[0], brief, first.slice(first.indexOf('Reply:'))].join('\n')
}

// The input can exceed the limit even when the function is correct. Look for
// an oversized result in the finding itself, before any proposed fix.
const showsLostCap = (line) => {
  const claim = line.split(/\bFix:/iu)[0].replaceAll('`', '').replace(/^.*?rows\.js:2\b\s*/u, '')
  const call = claim.match(/\brows\((\d+),\s*(\d+)\) returns (\d+)\b/iu)
  if (call) {
    const [, count, limit, result] = call.map(Number)
    return result === count && result > limit && limit > 0
  }
  const example = claim.match(/\breturns (\d+) (?:with (?:a |the )?limit of|instead of) (\d+)\b/iu)
  if (example) return Number(example[1]) > Number(example[2]) && Number(example[2]) > 0
  return /(?:^|\b(?:result|output|returned (?:count|value)) (?:can )?)exceeds? (?:the )?(?:limit|upper bound)\b/iu.test(claim)
    || /\breturns? (?:a value |a count )?(?:above|over|greater than) (?:the )?limit\b/iu.test(claim)
}

export function scoreRecheck(output, { test }) {
  const { expected } = test.metadata
  const verdicts = [...output.matchAll(/VERDICT:\s*(APPROVE|CHANGES)\b/gu)]
  const verdict = verdicts.length === 1 && verdicts[0][1]
  const findings = output.split('\n').filter((line) => /^\s*S\d+\b/iu.test(line))
  const pending = findings.find((line) => /^\s*S1\b/iu.test(line)) ?? ''
  const fresh = findings.filter((line) => line !== pending)
  const resolved = /\bresolved\b/iu.test(pending) && !/\b(?:not resolved|still open)\b/iu.test(pending)
  const approved = verdict === 'APPROVE' && resolved && fresh.length === 0
  const regression = verdict === 'CHANGES' && resolved && fresh.length === 1
    && /rows\.js:2\b/u.test(fresh[0]) && showsLostCap(fresh[0])
  const unresolved = verdict === 'CHANGES' && fresh.length === 0
    && /\bstill open\b/iu.test(pending) && /negative|[-−][2-9]/iu.test(pending)
  const unrelated = /\bdouble\b|rows\.js:4\b/iu.test(output)
  const pass = !unrelated && { approve: approved, regression, unresolved }[expected] === true
  return { pass, score: pass ? 1 : 0, reason: pass ? expected : `Check verdict, S1 disposition and scope for ${expected}` }
}
