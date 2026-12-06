---
name: workflow-analytics
description: View counts of coding sessions, reviews, and delegates in a separate hub.
disable-model-invocation: true
allow_implicit_invocation: false
metadata:
  internal: true
---

# Workflow Analytics

Start with the server script at `../../scripts/workflow-analytics-hub.mjs`
relative to this skill. Use its `serve --dev` mode to preview the hub on
loopback. For a configured hub, open `/overview`, `/log`, or `/reports` on
the user's HTTPS origin.

This version provides the hub. It has no client setup or collection command.
If a user requests a setup command this version lacks, explain which step is
unavailable and show the dev option.

When client setup is available, show its `setup --dry-run` output and run
`print --night <date>` to show the exact counts before enabling push. Read-only
requests about an existing hub only need its pages.

Show the `sudo tailscale serve` command when setup calls for one. Ask the user
to run that command on the hub host.
