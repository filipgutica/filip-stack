---
name: drift-audit
description: Use only when explicitly invoked to check whether a project or a named area still serves its purpose, which decisions deserve another look, and what is worth keeping. Read-only.
disable-model-invocation: true
---

# Drift audit

If we started today, knowing what we know now, what would we still build this way?

Audit the current project unless the user names a narrower scope. Follow dependencies only far enough to understand their effects on that scope. This is read-only. Report in the conversation and stop before making changes, filing issues or starting follow-up work.

## Establish the goal

Identify who relies on the project, what they need to accomplish and how they would know it worked. Use the current request and authoritative project sources. Label inferred intent and surface conflicting evidence. Consult raw session history only when the user asks for it.

Trace a representative task from the user's starting point to the actual outcome. Check what the project's success measures count. Even when every target is met, look for evidence that the goal itself has become obsolete.

Where agents do the work, can a fresh agent easily verify that outcome end to end? Try the documented check with representative inputs when safe and read-only. Look for a clear result the agent can inspect and reproduce after a fix. Identify where a person still has to test for the agent, separately from decisions that need human approval.

## Reconsider the decisions

Look across changes for costs that are easy to miss in a single review. Trace repeated fixes, duplicated decisions or unnecessary handoffs back to their cause. Check whether the same pattern occurs elsewhere before calling it systemic.

For each consequential choice, find the strongest reason to keep it. What breaks without it? Similar steps can protect different obligations. Verify what each protects before recommending removal or consolidation. If missing evidence could reverse the decision, withhold the recommendation and name the check that would settle it.

Compare keeping the current approach with the simplest credible way to meet today's need, including dropping the work entirely. Account for migration cost, lost behavior and complexity pushed onto other people or systems. Judge the difference by the effort, risk or user outcome that would change.

## Report the decision

Lead with whether the project is on track for its goal, bounded by what you inspected. Rank only material findings by impact. For each, show the evidence someone can check, the consequence, and the smallest worthwhile next step with a way to verify it. Point out what deserves to stay and why.

Separate observations from hypotheses. If the evidence supports staying the course, say so. If it is too thin to judge, say what remains unknown.
