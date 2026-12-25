# Developer demos

Use this for a film that shows a CLI, library, API or developer tool working. A viewer should be able to run what they saw and get the same result.

## Record before you design

Pick one task the tool finishes. Run it in a throwaway project with neutral names and no credentials, tokens or home paths. Save the session as text.

- Record the version, each command and its complete output. Use a pseudo-terminal when the tool prints differently to a pipe. Keep the script that recorded it.
- Keep the recording unedited. If a line is private or too long, change the setup and record again.
- Get approval before running anything that spends money, needs credentials or changes a shared system. If the tool cannot run, tell the user which claim lacks evidence. Never write the output yourself.

## Trace every visible string

Keep on-screen text in the HTML and reveal it with motion. Text typed in by a script or drawn in an image escapes the check.

- `data-source="session.txt:8"` names the recorded line. Quote install commands, code and product claims from the repository's own files the same way. Save a copy beside the composition.
- `data-editorial` marks a label such as "Before". It may orient the viewer but never state what the product does, a number or a comparison.

Show whole lines with their spacing, using `white-space: pre`. You may leave lines out, but not words, because a dropped flag or qualifier changes the claim. The one exception is enlarging a table already shown whole. If a missing line would change what viewers conclude, such as a warning or a confirmation prompt, show it.

```sh
python3 "$SKILL_DIR/scripts/demo_check.py" trace index.html
```

It fails on unmarked or altered text and lists labels and pictures for you to judge. It cannot tell whether a recording is genuine or still matches the current release. Rerun the recording script when the version changes.

## Stage the action and its effect

- Give each beat one action and the change it causes. Finish the command, pause briefly, then show the result. Keep both in view.
- Let movement connect the action to its effect. Move the thing the command acted on into its result: a port into its table row, or a stopped job marked and then removed. A result that only fades in explains less.
- Keep one stage. Leave the terminal, code or page in place and change only what the action changed. When a row disappears, its neighbors stay put.
- Open on the task, not a title card. Start the first action within about a second, and let any opening question share the frame with it. Two or three beats usually carry the idea. End on the result, then the install command if the brief needs one.
- Choose one easing curve, one base duration and one kind of transition, and reuse them. Move one thing at a time and hold still while people read. Stillness is part of the demo.
- Take color and type from the product. Let the action fill the frame. When a wide table is too small to read whole, show all of it first, just long enough to place the viewer. Then enlarge the table once to the columns the beat is about. Keep the command in place and in view, any warning or qualifier visible, and no text cut at the edge. Skip step numbers, progress bars and decoration.
- You may shorten waiting. Say so on screen when speed is part of the claim.

## Size type for where it plays

Start from the narrowest width the film will be shown at, such as a README column. A monospace character is about 0.6 em wide, so a line of 36 characters filling 80% of a 1920 px frame is about 71 px. If a line will not fit, change the setup, wrap it as the terminal would, or give a phone its own layout.

## Check the finished file

Render with the pipeline in use. For HyperFrames, run its `check` first for clipping, overlap and contrast. Mark intended stillness with `data-hold`. Then list each beat in `beats.json`, in seconds and pixels of the finished file:

```json
{"delivery_width": 830, "beats": [{"name": "clean", "window": [4.5, 9],
  "action": [150, 785, 1500, 80], "effect": [150, 885, 1500, 80],
  "read": "restore: wtree new fix/login"}]}
```

`action` and `effect` are x, y, width and height. Box one line of the smallest type people must read as the effect, without borders. `window` starts before the action and ends before that line next changes. `read` is the new text, empty when a line goes away.

```sh
python3 "$SKILL_DIR/scripts/demo_check.py" playback film.mp4 beats.json
```

It decodes the file and reports when the action and effect appear, how long the result holds and how tall its type is at the delivery width. It fails when the effect starts before the action ends, the hold is under a second or too short for three words a second, or the type is under 12 px. These are working floors. Give unfamiliar output longer.

Then watch at normal speed at the delivery width, once without pausing. Can you say what was run and what changed? If you can only sample frames, look at each action, effect and hold, and report that nobody has watched the pacing.

Deliver the film with its recording, recording script, composition and `beats.json`.
