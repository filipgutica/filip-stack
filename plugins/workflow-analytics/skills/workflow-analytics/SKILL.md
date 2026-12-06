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

Use `../../scripts/workflow-analytics.mjs` for the client. Show the output
of `setup --hub <origin> --source <dir> --dry-run`. Apply setup with push
disabled and show `print --night <date>` before enabling push. Use `status`
to check the local collector. For read-only requests about an existing hub,
open its pages.

Show the `sudo tailscale serve` command when setup calls for one. Ask the user
to run that command on the hub host.
