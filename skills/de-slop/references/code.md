# Code route

Inventory templates, fixtures, test helpers, examples, build scripts and executable configuration as well as source. Account separately for binaries, dependencies and generated data.

| Suspect | Try to prove |
| --- | --- |
| An assertion checks its own setup or a mock | A plausible implementation change makes it fail for the intended reason |
| A forwarding layer or unused option | It adapts types, lifecycle, diagnostics or a public contract |
| A comment narrates a statement | It explains a constraint, documents a public API or controls tooling |
| A compatibility path looks obsolete | Supported installs, persisted data or copied templates still need it |
| A fallback appears unreachable | A valid input or a trust boundary requires it despite earlier checks |
| Several copies implement one rule | They vary independently, ship separately or test each other |

Compare across assignments for repeated logic.

When defending a candidate, trace configuration, entry points, registries, build and release scripts, dynamic loading, package exports, documented commands, installed clients and forks. An empty import search cannot rule out consumers.

Keep one canonical copy of shared logic. Assign each removable physical line to one primary category and risk level. Union ranges by repository, revision and path before summing: 8–12 and 11–15 in one file cover eight lines. Subtract replacement lines once per combined change. Show gross lines, replacement estimates and net totals, grouped by type, location and risk.
