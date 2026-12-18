# Testing and debugging

Use the path that matches the requested change.

## New or corrected behavior

Choose a check that distinguishes the agreed outcome from a plausible failure. Reuse existing coverage. For a reversible, low-impact edit, prefer existing checks over a test that just repeats the implementation.

### Who writes the acceptance tests

The implementer writes routine tests. For high-risk behavior such as access control, billing or irreversible data changes, have a separate agent write the acceptance tests. One wrong assumption could otherwise shape both the code and its tests.

Start the author in a fresh context against the baseline. Keep the patch and the implementer's reasoning out of that context until the author has written the cases.

Provide the agreed requirements, trusted examples, public interfaces and existing tests. Limit edits to the assigned tests. Reuse adequate coverage. For each gap, ask for realistic inputs, the expected result and a plausible failure the case catches. Resolve disagreements against the requirements before changing an expectation.

If an independent author is unavailable, report the gap and any substitute evidence. Do not claim independence. The test author cannot independently review their own tests.

### Choose the evidence

For gaps in coverage, write the acceptance case before the change where practical.

- For a feature, exercise the affected user journey, including state carried across steps.
- For a migration, compare old and new results on representative inputs where behavior should agree. Check intentional differences against the new contract.
- For a calculation, check an invariant across varied inputs and boundaries. Derive expected values independently of the function under test.

For example, a successful new login cannot show whether existing sessions survive a migration. Start with a valid session from the old system and use it after the switch.

Prefer an observable result to a mock interaction. Use mocks or dependency injection at real boundaries when they make failure paths or timing deterministic.

If an automated test is not practical, reproduce the problem before the fix. Repeat the same reproduction after the fix. State why an automated regression test was not credible.

## Behavior-preserving refactor

1. Identify focused coverage for behavior that must not change.
2. Run it and record the passing baseline.
3. Make one structural change.
4. Run the same coverage again.

If credible coverage does not exist and the refactor risks observable behavior, add characterization coverage that passes before the refactor. For a low-impact structural change, focused inspection and repository checks may suffice. Do not force a failing test for behavior that must stay unchanged.

## Root-cause investigation

Do not patch the first visible symptom.

Credential and token diagnostics report only presence or absence, never values.

1. Reproduce the failure with the smallest reliable command.
2. Read the complete error and identify the first relevant failure boundary.
3. Trace the value, state, or control flow backward to its owner.
4. Compare a working path when one exists.
5. Form one evidence-backed hypothesis.
6. Use the smallest experiment that can disprove it.
7. Reuse suitable focused coverage or add a regression test for a credible uncovered failure. Confirm the expected failure before making the fix.

When a check fails after the change, classify it before editing:

- expected red evidence
- implementation regression
- stale or incorrect test
- unrelated existing failure
- infrastructure or environment failure

Do not weaken assertions, hide errors, remove edge cases, or update snapshots blindly. Treat existing tests as intended behavior unless live evidence shows that the contract changed or the test is wrong.

## Documentation and generated files

A red test is usually not useful for prose-only guidance, generated output, or mechanical configuration. Use the strongest replacement evidence. Examples include schema validation, a dry run, a focused diff, or a command that exercises the changed configuration.
