# Illustrated dialogue

Use this for human close-ups that show a lip roll or a cheek settling. You can animate the whole shot by hand.

## Stage the thought

1. Save the approved picture, sound, camera and cuts. Mark who speaks, what the listener notices and where the next thought lands. Hold a look through a pause. Watch with speech motion off. Let the listener react without mouthing the speaker’s words.
2. Fit a hidden rig to the illustration. Register the skull, jaw hinge near the ear, lip corners, two inner lip edges, cheeks, eyes and lids. Attach the upper teeth to the skull and the lower teeth to the jaw. Give the tongue room to move. Check the silhouette, line work and occlusion through the turn. Build newly visible surfaces. Avoid a mouth patch or a morph of the painting.
3. Give each shot its own clock, even on a return angle. Log its range, exact frame rate and start sample for each isolated voice. If a take starts at frame 80, frame 92 uses take frame 12. Count trims and subframe offsets once. Keep interpolation within the take and shot. Never smooth across a cut.

## Choose a speech source

Reuse controls that fit the edit before running a model again. If the motion distracts from the drawing, work by hand. Mark pauses, vowels, contacts and releases on the speaker’s isolated take. Key each lip edge separately.

## Painted mouth poses (optional)

Hold each mouth drawing long enough to read. Time the acting independently. Sample gaze, brows, cheeks, head, shoulders and camera at the delivery frame rate. A glance can lead a turn during one held vowel.

Choose shapes from this shot’s speech cues or hand-timed keys. A starting set is rest, breath, teeth, open, round, soft and laugh. At 24 fps, try easing between poses over one to three frames when time allows. For a P before a wide vowel, hold the seal, then ease the lips open. Let the jaw follow more softly.

Turn face and hair around one skull pivot. Match their depth at the temples. Let the jaw and eyes move relative to the skull. For each new angle, fit the jaw edge to the painted shadow. Include lit outer curls in the head outline and leave the wall outside.

## Optional local solve

Test a short line from one speaker’s clean mono PCM16 WAV (8–192 kHz) at edit speed. Keep breaths and pauses. Exclude other voices, narration, music and effects.

The [helper](../scripts/audio2face.py) runs on CPU. The tested setup uses Python 3.12, NumPy 2.5.5, SciPy 1.18.1 and ONNX Runtime 1.32.0. It reads local files without downloading weights or uploading audio.

Use authorized files from the [pinned NVIDIA Audio2Face-3D v3.0 revision](https://huggingface.co/nvidia/Audio2Face-3D-v3.0/tree/b74132732fd9a9d29b237bec193ded64c9745e91). Set `A2F_MODEL_DIR` to the directory with `network.onnx`, `network_info.json`, `bs_skin_Claire.npz`, `model_data_Claire.npz` and `model_data_<identity>.npz`. Claire provides the common lip map. Choose Claire, Mark or James for motion only. Keep the same profile across reverse shots.

Save beat weights in `line.json`. This example needs at least 30 frames. Adjust the keys to the actual words.

```json
{"speech":[[0,0],[3,1],[25,1],[29,0]],"joy":[[3,0],[10,0.12],[19,0]]}
```

Each pair gives a zero-based take frame and a strength from 0 to 1. Keys increase in time. Values interpolate linearly and are zero outside each keyed range. The required `speech` curve scales all six motion tracks after smoothing. Fade it to zero for listening. A silent prediction can still part the lips. Key a smile that lasts across the pause separately on the rig.

Optional channels from `params.emotions` in `network_info.json` guide the model. Give each at least two keys. A small lift and return to zero may be enough. Leave Audio2Emotion off by default. An extra automatic pass can exaggerate an already clear expression.

From the take folder, set `SKILL_DIR` to the folder containing this skill’s `SKILL.md`. Choose a new output file.

```sh
python -B "$SKILL_DIR/scripts/audio2face.py" line.wav line.npz \
  --model "$A2F_MODEL_DIR" --identity Claire --fps 24 --keys line.json
```

Use the exact rate, such as `24000/1001`. The helper resamples to 16 kHz and adds half a second of quiet lead plus a tail. It carries model state across overlapping seconds and keeps the middle 30 predictions at 60 Hz. It measures rest early in the lead and samples at exposure centres. Output frame zero starts with the WAV. Do not add the lead to the edit.

### Fit the performance

Open `data = numpy.load("line.npz", allow_pickle=False)`. Read `json.loads(str(data["metadata"]))` for the rate, frame count, source digest, model revision, profile, seed and keys. Expect the take duration times the frame rate, rounded up. XYZ offsets use the profile’s full mouth width. Positive X points to the character’s left, Y up and Z forward. Map to the drawing’s skull axes and scale translations by its mouth width.

- **Jaw.** Convert `jaw_rotvec` from axis-angle radians to rotation `R`. In the metadata, `jaw_center_widths` locates the five anchors’ rest centroid `C` relative to the midpoint between the lip corners. Rotate around the fitted hinge `H` and add `jaw_shift + (R - I)(H - C)` in rig coordinates. This preserves centroid travel. The nonnegative `max_jaw_fit_rms_widths` measures fit error in mouth widths. Smaller means a closer fit.
- **Lips.** `upper` and `lower` give nine paired XYZ offsets each, from negative to positive X. Anchor both corners. Positive upper Y minus lower Y means more separation than at rest. Limit the gap at contact so edges never cross. These offsets already include jaw travel. Avoid applying it twice.
- **Soft tissue.** Let `cheeks` (negative then positive X) settle behind the lips. Taper the motion before the eye sockets. Keep `tongue_tip` inside the opening. Reduce the gain if the face stretches or the drawing loses its character.

## Check the shot

After smoothing, seal both rims for M, B and P through every shutter sample of the marked exposures. Keep the jaw arc moving. Key the approach and release on either side of the seal. Touch the lower lip to the upper teeth for F and V. Project both rims for W and OO.

Compare one short exchange with the approved take. Keep sound, framing, cuts and captions identical. Watch at normal speed with sound, then muted. Check for choppy motion.

At native size, step through a lip closure and release, a head turn and a reaction. Look for a tooth gap, a twitch at rest, a doubled chin, hair stuck to the room or a sliding face. Check the visible seal even when the control reads zero.

If the lips merge with a phone, check which outline should hide the other. Adjust the hand pose or cut before rerunning the solver.

Check both sides of each cut and return. Save the fitted controls, rebuild command and next open test with the project.
