#!/usr/bin/env node
// Codex matches prefixes, including extra arguments. Validate the entire
// request before any I/O. No subprocess, repository config or login lookup.
const sha = /^[0-9a-f]{40}$/u
const states = new Set(['queued', 'in_progress', 'completed', 'waiting', 'pending', 'requested'])
const conclusions = new Set([null, 'success', 'failure', 'neutral', 'cancelled', 'skipped', 'timed_out', 'action_required', 'stale', 'startup_failure'])
const validId = (value) => Number.isSafeInteger(value) && value > 0

const status = async (repo, head) => {
  const name = `filipgutica/${repo}`
  const url = new URL(`https://api.github.com/repos/${name}/actions/runs?per_page=10`)
  if (head) url.searchParams.set('head_sha', head)
  const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'filip-stack-ci-status' }
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN
  if (token) headers.Authorization = `Bearer ${token}`
  const response = await fetch(url, { method: 'GET', headers, redirect: 'error', signal: AbortSignal.timeout(10_000) })
  if (!response.ok) throw new Error()
  const { workflow_runs: runs } = await response.json()
  if (!Array.isArray(runs) || runs.length > 10) throw new Error()
  return runs.map(({ repository, id, workflow_id, head_sha, status, conclusion }) => {
    if (repository.full_name.toLowerCase() !== name.toLowerCase()
      || !validId(id) || !validId(workflow_id) || typeof head_sha !== 'string' || !sha.test(head_sha)
      || (head && head_sha !== head) || !states.has(status) || !conclusions.has(conclusion)) throw new Error()
    return { id, workflow_id, head_sha, status, conclusion }
  })
}

const [repo, head, ...extra] = process.argv.slice(2)
if (!repo || !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,99}$/u.test(repo) || (head !== undefined && !sha.test(head)) || extra.length) {
  console.error('Usage: ci-status.mjs <repository-name> [40-character-lowercase-commit-sha]')
  process.exitCode = 2
} else {
  try {
    console.log(JSON.stringify(await status(repo, head)))
  } catch {
    console.error('GitHub Actions status unavailable. Check the repository, connection and existing access.')
    process.exitCode = 1
  }
}
