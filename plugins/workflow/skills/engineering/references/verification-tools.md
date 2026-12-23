# Verification tools

Select checks from the changed contract. Use repository-declared tools before optional tools. Do not install tools automatically.

| Concern | Preferred evidence |
| --- | --- |
| Behavior | Focused test, then the affected suite |
| Types and contracts | Repository compiler or type checker |
| Local rules | Existing ESLint, Oxlint, Biome, Ruff, Clippy, or equivalent command |
| Formatting | Existing formatter in check mode |
| Build or packaging | The smallest affected build or package validation |
| Coverage | Existing coverage command and changed-line coverage when configured |
| Architecture | Existing dependency rules, import rules, ArchUnit, dependency-cruiser, or Fallow rules |
| Security | Existing CodeQL, Semgrep, or project security checks |
| Dependency risk | Existing SCA or OSV-based check |
| Secrets | Existing gitleaks or equivalent check |

Run focused checks first. Add a broad suite only when the change affects shared behavior, public contracts, packaging, or integration boundaries.

## Dead code and duplication

Run the repository's own gate, such as its lint, Fallow or Knip script, with its config and baseline. Without one, do not run a default scan as a gate or add a tool unasked.

Treat findings as evidence to inspect. Dynamic entry points, framework discovery, generated imports, and external consumers make live code look unused. Before deleting a file, export, or dependency, check its callers, manifests, runtime loading, and public contract. Fix confirmed in-scope defects at their owner instead of suppressing them.

## Verification record

For each command, record:

- the contract it checks
- whether it passed, failed, or could not run
- the relevant failure, without copying noisy output
- replacement evidence for a skipped or unavailable check

Do not report a blocked, rejected, timed-out, or unavailable check as passed.
