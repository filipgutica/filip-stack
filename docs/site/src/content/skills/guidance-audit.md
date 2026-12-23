---
related: [agent-ready-environments, technical-writing]
---

## What it does

The advice OpenAI and Anthropic publish changes with each model, and rules
written for an older one can get in the way. Your agent opens the labs' current
documentation, finds the guides for the models you run, and compares your
instructions with them. It looks first for rules you can delete or narrow.

## When to use it

Use it on guidance you already have, or on a rule you are thinking of adding:

> Audit our AGENTS.md against the latest OpenAI and Anthropic guides.

> I want to add this rule to our review skill. Does it fit what the labs
> recommend now?

To score a whole repository on tests, setup, and review gates as well, use
[agent-ready-environments](../agent-ready-environments/).

## How it works

The skill holds links to the labs' documentation indexes, not a copy of their
advice, so each run reads what is published that day. It needs web access. A
guide the agent cannot open is listed as unread.

Some published advice is meant for apps that call a model directly, not for
files such as `AGENTS.md`. The agent checks what each guide covers before it
applies anything.

Your safety, permission, and approval rules stay in force, even when a guide
favors shorter instructions. When the labs disagree with each other or with a
rule you chose, you see both sides and decide.

[SKILL.md](https://github.com/filipgutica/filip-stack/blob/main/skills/guidance-audit/SKILL.md)
has the sources and the exact rules.

## What you get

- The guides it read, with links and dates.
- Findings that each quote a guide, and a separate list of the agent's own
  observations.
- Conflicts for you to settle, and models with no guide.

An audit changes nothing. Ask for the edits when you want them.
