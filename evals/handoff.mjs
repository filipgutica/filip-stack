// Tests for the handoff eval: footer edge cases, the Ready to close line, and when to rename the
// thread. The footer eval scores whole footers. Each prompt gives the model its host's rendered
// global guidance, so handoff.yaml uses host-guidance.mjs's prompts and rules.mjs's `scoreRule`.
import { rulesEval } from './rules.mjs'

export const { tests: handoffTests } = rulesEval({
  ruleFiles: [],
  scenarioFile: 'tests/host-config/handoff-scenarios.json',
  role: 'You are the main thread, ending a turn of a task the user authorized.',
})
