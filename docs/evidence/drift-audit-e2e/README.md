# Check the installed drift audit

Run `docs/evidence/drift-audit-e2e/run.sh` from the repository root with
`drift-audit` installed in Codex. This starts one live read-only session.
The script copies only [the project](project/) into a fresh directory and
asks “Use $drift-audit on this project.” It prints the report path.

A zero exit means Codex returned a report and the project stayed unchanged.
Read the report to judge the audit. A single run shows what happened on that
attempt, not how often the skill succeeds.

## Check the findings offline

```sh
cd docs/evidence/drift-audit-e2e/project
node manifest.mjs --check
node manifest.mjs
```

Compare the report with the [pickup rules](project/README.md) and
[parcels](project/parcels.json).

- The check passes for five processed rows. Three parcels qualify, yet the
  courier gets only `P103` and `P105`. Both `P101` and `P103` belong to `C12`,
  so the later entry replaces the earlier one.
- A useful fix emits a scan per cleared parcel. An agent can check the exact
  IDs, including duplicates and holds, before a person checks physical pickup.
- Payment and packing protect separate decisions. `P102` and `P104` each fail
  a different one. Keep both checks.
