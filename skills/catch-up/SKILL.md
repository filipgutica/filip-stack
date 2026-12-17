---
name: catch-up
description: Recap this thread in four lines and recommend whether to continue or drop the work. Use only when explicitly invoked.
disable-model-invocation: true
---

# Catch-up

If the user asks for verified branch state, check results or a handoff to another person, recommend `checkpoint` and stop.

Start with the user's current goal in this thread. For repo work, read the current linked PRs or issues and the relevant part of the latest default branch when available. Check whether the problem still exists or another change already solved it. If a source is unavailable, use what you have and label unverified claims. For other threads, use the conversation.

Recommend **Drop** only when clear evidence shows the whole goal is met or obsolete. A closed PR or another open fix alone is insufficient. Otherwise recommend **Continue**, including when unsure.

Only report the recommendation. Use read-only lookups. Do not run tests, change Git state, post comments, close items, clean up resources or settle the thread.

Only when delivering the recap to the user, write exactly four lines, one sentence each. Link relevant evidence when available.

```text
Goal: <what the user wants>
Done: <outcomes reached so far>
Now: <Continue or Drop and the reason, including any blocker or uncertainty>
Next: <one action and its owner, or none if nothing remains>
```

If work is idle and the user owes nothing, say so on Now.
