# Illustrated dialogue

Use this for a human face large enough to see a lip roll or a cheek settle. Start with the drawing and the acting beat. You can do the whole shot by hand.

## Stage the thought

1. Save the approved picture, sound, camera and cut points. Mark who speaks, what the listener notices and where the next thought lands. Hold a look through a pause. Let a glance lead a turn or a hand gesture. Watch with speech motion disabled.
2. Fit a hidden rig to the illustration. Register the skull, jaw hinge near the ear, lip corners, two inner lip edges, cheeks, eyes and lids. Attach the upper teeth to the skull and the lower teeth to the jaw. Give the tongue room to move. Check the silhouette, line work and occlusion through the turn. Build newly visible surfaces. Avoid a mouth patch or a morph of the painting.
3. Give each shot its own clock, even when a drawing returns after a reverse angle. Log the shot range, exact frame rate and position of the first sample of each isolated voice. For a take starting at frame 80, frame 92 uses take frame 12. Account for any trim or subframe offset once. Keep both interpolation samples inside the same take and shot.

## Choose a speech source

Reuse controls that match the edit. If the model is unavailable or the motion distracts from the drawing, work by hand. Mark pauses, vowel shapes, contacts and releases on the dry take. Key separate lip edges and a slower jaw arc. Follow the same contact and playback checks below.

For an optional local solve, use one speaker’s clean mono PCM16 WAV (8–192 kHz) at the speed heard in the cut. Keep breaths and pauses. Leave out other voices, narration, music and effects. Use a short line to check the fit first.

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

## Fit the performance

Open `data = numpy.load("line.npz", allow_pickle=False)`. Read `json.loads(str(data["metadata"]))` for the rate, frame count, source digest, model revision, profile, seed and keys. Expect the take duration times the frame rate, rounded up. XYZ offsets use the profile’s full mouth width. Positive X points to the character’s left, Y up and Z forward. Map to the drawing’s skull axes and scale translations by its mouth width.

- **Jaw.** Convert `jaw_rotvec` from axis-angle radians to rotation `R`. In the metadata, `jaw_center_widths` locates the five anchors’ rest centroid `C` relative to the midpoint between the lip corners. Rotate around the fitted hinge `H` and add `jaw_shift + (R - I)(H - C)` in rig coordinates. This preserves centroid travel. The nonnegative `max_jaw_fit_rms_widths` measures fit error in mouth widths. Smaller means a closer fit.
- **Lips.** `upper` and `lower` give nine paired XYZ offsets each, from negative to positive X. Anchor both corners. Positive upper Y minus lower Y means more separation than at rest. Limit the gap at contact so edges never cross. These offsets already include jaw travel. Avoid applying it twice.
- **Soft tissue.** Let `cheeks` (negative then positive X) settle behind the lips. Taper the motion before the eye sockets. Keep `tongue_tip` inside the opening. Reduce the gain if the face stretches or the drawing loses its character.

After smoothing, seal both rims for M, B and P through every shutter sample of the marked exposures. Keep the jaw arc moving. Key the approach and release on adjacent frames. Touch the lower lip to the upper teeth for F and V. Project both rims for W and OO.

## Check the shot

Watch with sound at speed, then muted. Step through the rendered approach, contact and release at native size. Look for a bright tooth gap, a drifting line or a twitch at rest. A zero control alone cannot prove a visible seal.

A mouth can open on cue yet blur into a phone held to the cheek. Compare the lip outline with the drawing. Check which edge hides the other as the phone moves. If the outlines merge, adjust the hand pose or the cut before rerunning the solver.

Check both sides of each cut and return. Compare against the approved take with identical framing, sound, timing and captions. Keep the fitted controls and rebuild command with the project.

For example, a local note can tell the next editor where to resume.

> Keep `shots/08/take2.mov` at 00:00:03:08 (24 fps). Reuse `line.wav` and `line.npz`. One preview, two minutes. Wider vowels still merged with the phone. Next, check whether lowering the hand clears the lip on the contact frame.
