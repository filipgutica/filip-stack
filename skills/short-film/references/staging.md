# Shot timing and staging

Use either helper from [staging.py](../scripts/staging.py) in the shot build.
Put the skill's scripts directory on the Python import path. Both helpers
use the standard library. For finished footage, inspect the cut directly.

## Follow the take

Mark only actions whose timing depends on a word, breath or effect. Give
repeated sounds distinct names. Measure seconds from the shot's first frame
on the current edit, including trims. Keep offsets in frames. A look can
anticipate a word, a response can follow it. Leave independent action alone.

```python
from staging import cue_frames

times = {"bell1": "0.50", "bell2": "2.00"}
actions = {"look": ("bell1", -2), "turn": ("bell2", 2)}
keys = cue_frames("24", times, actions, 96)  # look 10, turn 50
```

Feed those frames to the animation keys. For fractional rates pass e.g.
`"24000/1001"`. Each absolute time rounds to the nearest frame, ties to even.
When a recording or edit changes, remeasure its cues and rerun. If the
second bell moves to 2.50 s, the turn moves to 62 and the look stays at 10.
Resolve lost cues, out-of-shot keys and actions that now overlap in the edit.
Listen at normal speed with the surrounding shots.

## Check the scene before shading

In the renderer's frame loop, sample the evaluated pose and delivery camera
after constraints and animation. For each frame, supply the measurements
below in consistent scene units. The helper checks numbers you supply. It
cannot discover geometry in a scene file or infer intent from pixels.

```python
from staging import check_frame

errors = check_frame(50, clearance=0.15, contacts={"heel": 0.02},
                     bounds={"hand": (0.2, 0.4, 0.6, 0.7)},
                     sight={"eyes": (2.0, 1.5)}, tolerance=0.001)
# ['50: heel off surface', '50: eyes obscured']
```

- **Clearance** is the signed distance to the nearest forbidden surface
  after subtracting the camera's safety margin. Zero or less is a collision.
- **Contacts** map planted points to signed gaps along the support normal.
  Set tolerance to the largest harmless error at scene scale. During a step,
  check the supporting foot and resume the other at touchdown.
- **Bounds** are unclamped projected edges (left, top, right, bottom) as
  fractions of the delivery crop from its top left. Check only details that
  must fit. Sample the handle during a handoff, even between key poses.
- **Sight** pairs each required point's camera distance with the first
  blocker distance on its ray, or `None` for a clear ray. Exclude the target
  surface. Use a nonpositive target for points behind the camera.

Collect errors with the shot ID. Correct unintended failures before the
expensive render. Limit exceptions to named points and planned frames.
Report unavailable measurements as unchecked. Inspect those in a rough
preview along with acting, fast contacts and both sides of cuts.
