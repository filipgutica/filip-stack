// Check agreement on a snapshot. The caller verifies the sources and live merge conditions.
import { readFileSync } from 'node:fs'

const [pr, base, head] = process.argv.slice(2)
const panel = ['gpt-6.3-astra', 'claude-fable-5-2', 'gemini-4-neon']
const fullSha = /^[a-f0-9]{40}$/u

const hold = (reason) => {
  console.error(`Hold: ${reason}`)
  process.exit(1)
}

if (!/^[\w.-]+\/[\w.-]+#[1-9]\d*$/u.test(pr) || !fullSha.test(base) || !fullSha.test(head)) {
  hold('expected owner/repo#number, full base SHA and full head SHA')
}
let votes
try {
  votes = JSON.parse(readFileSync(0, 'utf8'))
} catch {
  hold('expected a JSON array of votes on stdin')
}
if (!Array.isArray(votes) || votes.length !== panel.length) hold('expected exactly three votes')
for (const model of panel) {
  const vote = votes.find(item => item?.model === model)
  if (!vote) hold(`missing ${model}`)
  if (vote.pr !== pr || vote.base !== base || vote.head !== head) hold(`${model} reviewed a different snapshot`)
  if (!Array.isArray(vote.caveats) || vote.caveats.length) hold(`${model} did not clear all caveats`)
  if (vote.win !== 'high' || vote.risk !== 'low' || vote.ship !== true) hold(`${model} did not clear both ratings and shipping as is`)
}
console.log('unanimous')
