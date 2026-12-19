// Guards this repository's GitHub Actions workflows against CI waste: a metadata-only PR
// edit must not rerun the test suite, a newer PR push cancels the run it supersedes, and
// pushes to main (release, Pages deploy) are never cancelled. The fixtures below prove the
// policy rejects each regression and still allows the reruns that new code or a new base needs.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { parse } from 'yaml'

const workflowsDir = new URL('../../.github/workflows/', import.meta.url)
const readWorkflows = () => Object.fromEntries(
  readdirSync(workflowsDir)
    .filter((name) => name.endsWith('.yml'))
    .map((name) => [name, parse(readFileSync(new URL(name, workflowsDir), 'utf8'))]),
)

// Commands that install, build or test the code. A workflow that only reads PR metadata runs none.
const heavyCommand = /pnpm (check|test|build|exec)|node --test|playwright|semantic-release/u
const prCancel = '${{ github.event_name == \'pull_request\' }}'

const pullRequest = (workflow) => {
  if (!workflow.on || !('pull_request' in workflow.on)) return undefined
  // A bare `pull_request:` listens to opened, synchronize and reopened.
  return { types: workflow.on.pull_request?.types ?? ['opened', 'synchronize', 'reopened'] }
}
const pushesMain = (workflow) => (workflow.on?.push?.branches ?? []).includes('main')
const steps = (workflow) => Object.values(workflow.jobs ?? {}).flatMap((job) => job.steps ?? [])
const runsHeavy = (workflow) => steps(workflow).some((step) => heavyCommand.test(step.run ?? ''))

const ciPolicyViolations = (workflows) => {
  const violations = []
  const onEdited = Object.entries(workflows).filter(([, workflow]) => pullRequest(workflow)?.types.includes('edited'))
  for (const [name, workflow] of Object.entries(workflows)) {
    const pr = pullRequest(workflow)
    if (workflow.on && 'pull_request_target' in workflow.on) {
      violations.push(`${name}: pull_request_target runs PR code with a write token and secrets`)
    }
    if (pr?.types.includes('edited') && runsHeavy(workflow)) {
      violations.push(`${name}: a PR title or description edit reruns build or test steps on unchanged code`)
    }
    const cancel = workflow.concurrency?.['cancel-in-progress']
    if (pushesMain(workflow) && cancel !== undefined && cancel !== false && cancel !== prCancel) {
      violations.push(`${name}: cancel-in-progress can cancel a push to main, which releases or deploys`)
    }
    if (pr?.types.includes('synchronize') && runsHeavy(workflow) && cancel !== prCancel && cancel !== true) {
      violations.push(`${name}: a newer PR push does not cancel the run it supersedes`)
    }
  }
  const lintsTitle = onEdited.some(([, workflow]) => steps(workflow).some((step) => /commitlint/u.test(step.run ?? '')))
  if (!lintsTitle) violations.push('no workflow lints the PR title when it is edited')
  const watchesBase = onEdited.some(([, workflow]) => steps(workflow).some((step) => /changes\.base/u.test(step.if ?? '')))
  if (!watchesBase) violations.push('no workflow flags a changed base branch, which needs a full rerun')
  return violations
}

test('the repository workflows pass the CI cost policy', () => {
  assert.deepEqual(ciPolicyViolations(readWorkflows()), [])
})

test('the CI artifact is uploaded only for the main push that releases it', () => {
  const upload = readWorkflows()['ci.yml'].jobs.validate.steps.find((step) => step.uses?.startsWith('actions/upload-artifact'))
  assert.match(upload.if, /github\.event_name == 'push'/u)
})

test('the policy rejects each CI waste regression', () => {
  const regress = (name, change) => {
    const workflows = structuredClone(readWorkflows())
    change(workflows[name])
    return ciPolicyViolations(workflows)
  }
  // Little Explorers: a description edit repeated a 12-minute Playwright job on identical code.
  assert.match(
    regress('ci.yml', (ci) => ci.on.pull_request.types.push('edited')).join('\n'),
    /ci\.yml: a PR title or description edit reruns build or test steps/u,
  )
  assert.match(
    regress('ci.yml', (ci) => { ci.concurrency['cancel-in-progress'] = true }).join('\n'),
    /ci\.yml: cancel-in-progress can cancel a push to main/u,
  )
  assert.match(
    regress('ci.yml', (ci) => { delete ci.concurrency }).join('\n'),
    /ci\.yml: a newer PR push does not cancel the run it supersedes/u,
  )
  assert.match(
    regress('pages.yml', (pages) => { pages.on.pull_request_target = pages.on.pull_request }).join('\n'),
    /pages\.yml: pull_request_target/u,
  )
})

test('the policy keeps title lint on edits, a base-change notice, and full runs for new commits', () => {
  const regress = (change) => {
    const workflows = structuredClone(readWorkflows())
    change(workflows)
    return ciPolicyViolations(workflows).join('\n')
  }
  // Dropping the edited trigger entirely would stop title lint and leave a retargeted base unchecked.
  assert.match(
    regress((workflows) => { workflows['pr-title.yml'].on.pull_request.types = ['opened', 'synchronize', 'reopened'] }),
    /no workflow lints the PR title when it is edited[\s\S]*no workflow flags a changed base branch/u,
  )
  const ci = readWorkflows()['ci.yml']
  // New commits and the squash commit on main still run the full suite.
  assert.ok(ci.on.pull_request.types.includes('synchronize'))
  assert.deepEqual(ci.on.push.branches, ['main'])
})
