# Third-party notices

`review-loop` adapts the `sol-loop` skill from Theo Browne's tstack. The local
adaptation selects a reviewer and an independent arbiter by role or explicit request,
adds `agents/openai.yaml` for Codex and drops the "Reviewed with
sol-loop" line that upstream adds to the PR description, because pull requests
here carry no AI attribution. Rechecks and arbitration cover pending
findings and regressions from the latest patch. The lead reports outcome
counts for each completed round.

The repository's `upstream-sync` skill compares the tracked path with upstream
and advances the baseline after review.

## tstack

Source: https://github.com/t3dotgg/tstack
Tracked path: `skills/sol-loop`
Baseline: `1b7c50ecfdd8` (default branch, reviewed 2026-12-11)

MIT License

Copyright (c) 2026 Theo Browne

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
