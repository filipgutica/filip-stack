// Test the coding standards alongside Engineering and the review workflows that apply them.
import { rulesEval } from './rules.mjs'

export const { tests: codingStandardsTests } = rulesEval({
  ruleFiles: [
    'host-config/agents/CODING_STANDARDS.md',
    'plugins/workflow/skills/engineering/SKILL.md',
    'plugins/workflow/skills/engineering/references/delegation-and-review.md',
    'skills/full-send/references/council-gate.md',
  ],
  scenarioFile: 'tests/host-config/coding-standards-scenarios.json',
  role: 'You are a coding agent that follows the coding standards and review guidance below.',
})
