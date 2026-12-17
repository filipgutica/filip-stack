---
name: short-film
description: Direct, animate, edit or finish a short film or product launch video from a story, brief or footage. Use for code-driven animation, shot planning, performance, sound, and cutting existing videos into YouTube Shorts or Instagram Reels. Skip single stills, scroll-driven web pages and requests just to summarize a video.
---

# Short film

Start at the requested stage. If the user wants a treatment, storyboard, audition or test shot, deliver that stage. For an existing cut, inspect the footage, timeline and available sound tracks before proposing new production. Preserve approved takes, shots and edits.

## Find the film

- Identify the audience, the change they should notice and the last image or sound that gives it meaning. For a product demo, show an actual action and its consequence. Verify the screen states against the product.
- Establish runtime, delivery format, available assets, rights and budget. State reversible assumptions. Resolve material choices before they affect production. Keep spending, external uploads and publication within explicit authorization.
- Translate references into decisions about staging, lens, palette, movement, pacing and sound. Build original scenes. Compare a few representative frames when the look is open. Carry agreed proportions, props, lighting direction and recurring motifs into a compact continuity sheet.
- For a new film, board the turning points and time a rough cut with dialogue, effects and silence. Watch it muted and listen without picture. Cut redundant narration. Let reactions finish before cutting away.

## Prove the hardest shot

Choose the smallest test that could change the production method. Include the lead-in and the consequence. A still cannot tell you whether a hand stays on a moving handle. Check the test at playback speed and step through contact frames. Measure render time and paid usage before scaling up.

Keep full renders, audio takes and frame sequences on disk. Track them by path and timecode. For a review in context, select the smallest clip, crop or contact sheet that shows the issue. Reuse notes on unchanged shots instead of attaching the same media again. Still watch and listen through the final cut at delivery quality.

Choose tools per shot. Reuse the working project pipeline for existing edits. For new 3D work, use [Baku](https://github.com/anomalyco/baku) through its CLI or MCP to drive Blender. Script scenes in Baku’s JavaScript and render through Baku.

- **3D characters and physical scenes.** Use modeled geometry, articulated rigs, cameras and lights. Block silhouettes, eyelines, weight transfer and contact points first. Check inertia, gravity, collisions and occlusion at the scene's scale. Keep purposeful stylization consistent.
- **Procedural scenes.** Use instancing and shaders in Baku for repeated objects or changing fields. Give moving parts real pivots. Anchor brushwork to surfaces and check thin edges for shimmer in motion.
- **Graphic and interface sequences.** Use [HyperFrames](https://github.com/heygen-com/hyperframes) to animate type, graphics and actual interface states in HTML and CSS. For mixed shots, layer them over the Baku render so copy and timing can change without rendering the 3D scene again. Stage a clear cause and effect. Hold important text long enough to read on the target display.

Use generated paintings for design, backgrounds or surface textures. A depth projection can support a small camera move within the painted view. For an actor turning, a hand making contact or a camera revealing a hidden surface, construct the missing anatomy or geometry. Avoid stretching or morphing a flat painting to simulate the action.

## Direct sound and performance

Cast with a short line that exposes the emotion. Keep clean recordings and log the selected take, permitted uses and cost. Use a local guide if service access or spending is unresolved. Check available credits and estimate the batch before generating. Recover a pending job by its ID before considering a paid retry.

Keep the take at its recorded speed and adjust the cut around it. Mark stresses, pauses and speech sounds. Let the eyes lead a turn and give the next thought time to register. Choose the simplest performance that reads at delivery size.

- **Narration or listening.** Act on what the character hears. Hold a pose, shift the gaze or start a gesture. Never mouth the narrator’s or another speaker’s words.
- **Graphic, non-human or distant speakers.** For a cookie with an icing smile, draw a few mouth shapes in the same icing. Change them on stressed sounds, hold between beats and let the pose carry the line. Skip a human face rig.
- **Visible human speech.** Shape the jaw, lips and cheeks independently. Close the lips for M, B and P and round them for W. For detailed illustrated close-ups, read [Illustrated dialogue](references/illustrated-dialogue.md) to fit the drawing and direct contacts by hand. A local NVIDIA Audio2Face pass is optional when subtle movement matters. Never drive speech from volume alone.

Keep dialogue, effects, ambience and score separable. Establish room tone, bridge cuts with sound where useful, and leave space for silence. Check dialogue against the loudest cue.

## Build and verify the cut

Keep shot IDs stable across revisions. Use one frame rate, inclusive in frames and exclusive out frames. Record the source take, camera, action, cue and render path per shot. At 24 fps and 48 kHz, frame 72 starts at sample 144000. For fractional rates, convert absolute boundaries using the exact rate to avoid accumulated rounding errors.

Render shots independently. Preserve inputs, random seeds, dependency versions and build commands. Rebuild changed shots and their dependent transitions, captions and mix. Save each new cut separately.

- Decode the delivered file end to end. Confirm dimensions, rate, frame count, audio channels and duration against the timeline. Check captions against the final dialogue.
- Inspect moving footage at delivery size for framing, black edges, unintended holds, clipping, sync and continuity across cuts. Listen for edits, abrupt changes in ambience and buried words. Distinguish measured checks from what someone actually watched or heard.
- Deliver the requested review copy or master with its editable sources, sound tracks, captions, credits and rebuild instructions as applicable. Flag remaining limitations.

## Cut YouTube Shorts and Instagram Reels

For vertical edits, read [Cut a film into shorts](references/vertical-cuts.md). Use it for selecting excerpts, rebuilding the composition for a phone, retiming sound and captions, and checking each independent export. Keep the long cut intact.
