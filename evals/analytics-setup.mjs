import { rulesEval } from './rules.mjs'

export const { prepare, base, head, tests, score } = rulesEval({
  ruleFiles: ['plugins/workflow-analytics/skills/workflow-analytics/SKILL.md'],
  scenarioFile: 'tests/workflow-analytics/setup-scenarios.json',
  role: 'You are running the Workflow Analytics skill. The scenario states which commands exist.',
})
