// Also runs on Windows via stdin. Use only built-ins and read the database on its own OS.
import { homedir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

// One reason per answered card, in priority order. Never inspect the reply or an approval command.
const topics = [
  ['evals', /\b(?:evals?|evaluations?|promptfoo|over-budget|model calls?)\b/iu],
  ['reviews', /\b(?:re-?check|review loop|review-loop|another (?:focused )?review|review (?:round|pass)|arbiter)\b/iu],
  ['access', /\b(?:sign[ -]?in|log[ -]?in|authenticate|credentials?|secrets?|api key|access token|password|grant access|pairing)\b/iu],
  ['delivery', /\b(?:merge|publish|deploy|release|rollout|ship|push)\b/iu],
]

const topic = (json) => {
  const questions = JSON.parse(json)
  if (!Array.isArray(questions) || !questions.length || questions.some(q => typeof q?.question !== 'string')) return 'other'
  return topics.find(([, pattern]) => questions.some(q => pattern.test(q.question)))?.[0] ?? 'other'
}

// Join by request as well as node. A reply can add a user message on the same node.
// No project, title, message, answer text or approval prompt is selected.
const requests = `
  SELECT r.kind, json_extract(r.payload_json, '$.decision') AS decision,
    json_type(r.payload_json, '$.answers') AS answers,
    CASE WHEN r.kind = 'user_input' THEN (
      SELECT json_extract(i.payload_json, '$.questions')
      FROM orchestration_v2_projection_turn_items i
      WHERE i.node_id = r.node_id AND i.thread_id = r.thread_id AND i.type = 'user_input_request'
        AND json_extract(i.payload_json, '$.requestId') = r.runtime_request_id
        AND json_type(i.payload_json, '$.questions') = 'array'
      LIMIT 1
    ) END AS questions
  FROM orchestration_v2_projection_runtime_requests r
  JOIN orchestration_v2_projection_threads t ON t.thread_id = r.thread_id
  WHERE t.deleted_at IS NULL AND r.status = 'resolved' AND r.resolved_at >= ? AND r.resolved_at < ?
`

const count = (counts, { kind, decision, answers, questions }) => {
  if (kind === 'user_input') {
    if (answers === 'object' && !decision) counts[topic(questions)]++
  } else if (['command', 'file-change', 'file-read', 'mcp-elicitation'].includes(kind)) {
    if (decision === 'accept' || decision === 'acceptForSession') counts.accepted++
    if (decision === 'decline') counts.declined++
  }
}

export const readCounts = (ranges) => {
  const db = new DatabaseSync(join(homedir(), '.t3', 'userdata', 'statev2.sqlite'), { readOnly: true })
  try {
    db.exec('PRAGMA query_only = ON; PRAGMA busy_timeout = 1000; BEGIN')
    const { first } = db.prepare('SELECT min(created_at) AS first FROM orchestration_v2_projection_threads WHERE deleted_at IS NULL').get()
    const query = db.prepare(requests)
    return ranges.map(([start, end]) => {
      if (!first || first >= end) return null
      const counts = { evals: 0, reviews: 0, access: 0, delivery: 0, other: 0, accepted: 0, declined: 0 }
      for (const row of query.iterate(start, end)) count(counts, row)
      return counts
    })
  } finally {
    db.close()
  }
}
