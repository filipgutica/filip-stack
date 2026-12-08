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
loopback. For a configured hub, open `/overview`, `/review-loops`, `/log`,
or `/reports` on the user's HTTPS origin.

To install a hub, show `setup --config <file> --dry-run` before you apply
`setup --config <file>`. When setup reports `route: missing`, show the
`sudo tailscale serve` command it printed and ask the user to run that
command on the hub host. Do not run it yourself. When setup refuses because
Funnel is on or the port serves another target, report the refusal and stop.

Use `../../scripts/workflow-analytics.mjs` for the client. Show the output
of `setup --hub <origin> --source <dir> --dry-run`. Apply setup with push
disabled and show `print --night <date>` before enabling push. Use `status`
to check the local collector. For read-only requests about an existing hub,
open its pages.

On a machine with Field Guide's nightly report, keep its history: run setup
with `--sources-from-field-guide <guide-root>` in place of `--source`, then
`import-field-guide --guide-root <guide-root>`, then `backfill`. Run the
import before `backfill`; `backfill` fills only the days the import left
missing.

Use `setup --rollback` and `setup --resume` to hold and release a previous
runner, and `setup --remove` to uninstall.
