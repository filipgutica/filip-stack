---
name: catch-up
description: Recap this thread in four lines so the user can pick it up again. Use only when explicitly invoked.
disable-model-invocation: true
---

# Catch-up

Use only the conversation. Make no tool calls. For verified branch state, check results or handoff to another person, recommend `checkpoint` and stop.

Otherwise reply in four lines.

```text
Goal: <the thread's overall goal, from the user's current ask>
Done: <outcomes reached so far>
Now: <what is in progress, or what the thread is waiting on>
Next: <the next step, and who owns it>
```

Use one sentence per line. Link PRs, files and threads when links exist. Label unverified claims. If work is idle and the user owes nothing, say so on `Now` to signal closure.
