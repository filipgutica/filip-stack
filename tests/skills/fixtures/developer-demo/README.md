# Developer demo fixture

A 13-second film of `wtree` 0.7.0 removing a worktree whose commit is already in `main`. `tests/skills/demo_check_test.py` breaks it one way per guard.

- `capture.sh` recorded `session.txt`. Do not edit the recording.
- `index.html` is a HyperFrames composition. Copy GSAP 3.14.2's `gsap.min.js` beside it to render.
- `beats.json` holds the times and regions for the playback check.

```sh
work=$(mktemp -d)
cp tests/skills/fixtures/developer-demo/index.html "$work"
curl -fsSo "$work/gsap.min.js" https://cdn.jsdelivr.net/npm/gsap@3.14.2/dist/gsap.min.js
npx hyperframes@0.10.70 render "$work" --output "$work/film.mp4"
python3 skills/short-film/scripts/demo_check.py trace tests/skills/fixtures/developer-demo/index.html
python3 skills/short-film/scripts/demo_check.py playback "$work/film.mp4" tests/skills/fixtures/developer-demo/beats.json
```
