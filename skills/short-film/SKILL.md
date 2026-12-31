---
name: short-film
description: Direct, animate, edit or finish a short film or product launch video from a story, brief or footage. Use for code-driven animation, shot planning, performance, sound, and cutting existing videos into YouTube Shorts or Instagram Reels. Skip single stills, scroll-driven web pages and requests just to summarize a video.
---

# Short film

Deliver the requested stage. For revisions, start with the local shot notes, footage, timeline and sound. Preserve approved takes, shots and edits.

## Find the film

- Identify the audience, the change they should notice and the final image or sound. For demos, verify screen states and show the action and its consequence. When viewers should repeat a CLI, library, API or other developer tool's steps, read [Developer demos](references/developer-demos.md) before planning shots. For a launch or feature film built from a product's interface, with a moving camera and music, read [Product launch films](references/product-launch.md) instead.
- Check runtime, format, assets, rights and budget. State reversible assumptions and settle consequential choices early. Spending, uploads and publication require explicit authorization.
- Use references to choose staging, lens, palette, motion, pacing and sound for original scenes. Compare style frames. Save an approved one and track proportions, props, lighting direction and motifs.
- For a new film, board turning points and time a rough cut with dialogue, effects and silence. Watch muted and listen without picture. Trim redundant narration. Let reactions finish.

Before polish, can a viewer tell who wants what, what changed and why the next action follows? If a reaction feels unearned, show its cause in the boards or cut. Fix pacing locally unless the problem recurs elsewhere.

For actions tied to words or sounds, or shots with scene geometry, read [Shot timing and staging](references/staging.md). Recalculate only linked actions from the current recording. Before rendering, check framing, sight lines, camera clearance and planted contacts against the shot’s intent. Allow deliberate exits and lifts only where planned.

## Test the hardest shot

Save the last approved cut. Name the question and what viewers should notice. Set small limits on time, renders, tokens and spending. Track actual use. Test one hard line or action, then the exchange with props and reactions, before a whole sequence.

Change one thing. Compare at normal speed with sound and the surrounding shots fixed. Check both sides of each cut against the approved art. Even perfect sync can leave a reaction unclear. Keep extra motion, stronger filters or 3D only if the beat improves.

Stop if the beat reads no better or the budget runs out. Keep the stronger cut. If the change is merely more noticeable, keep the approved one. Retry only if you can test a different explanation within the remaining budget.

Keep media on disk. Share paths, timecodes and only the excerpt or crop needed. Reuse notes on unchanged shots. Limit delegated reviews to named shots, one question and a budget. Say which parts you watched, heard or only measured.

## Choose tools per shot

Reuse the working pipeline. For new 3D work, prefer [Baku](https://github.com/anomalyco/baku) to script and render Blender scenes in JavaScript via CLI or MCP.

- **3D characters and physical scenes.** Block silhouettes, eyelines, weight transfer and contact with articulated models, cameras and lights. Check inertia, gravity, collisions and occlusion at scene scale. Keep stylization consistent.
- **Procedural scenes.** Use instancing and shaders for repeated objects or changing fields. Give moving parts real pivots. Anchor brushwork to surfaces and check for shimmer.
- **Graphic and interface sequences.** [HyperFrames](https://github.com/heygen-com/hyperframes) can animate type, graphics and real interface states in HTML and CSS. Layer them over a 3D render to edit copy or timing independently. Show cause and effect. Allow reading time at delivery size.

Use paintings for design, backgrounds or textures. Limit depth projection to small moves within the painted view. Build missing surfaces for turns, contact and reveals. Never stretch or morph a flat painting to fake movement (**rubber stretch**). When code moves painted layers, read [Painted cut-outs](references/painted-cutouts.md) before ordering art, animating or reviewing.

Step through contact and occlusion against the original shapes before regenerating or debugging a model. If a pose drifts, fix the source or staging, or cut on a clean pose. Avoid filtering or interpolating mismatched drawings.

## Direct sound and performance

Cast with a short line that reveals emotion. Keep clean takes and log permissions and cost. Use a local guide until access and spending are clear. Check credits and estimate batch cost before generating.

Mark stresses, pauses and speech sounds. Cut around the take at its recorded speed. Let the eyes lead a turn and give the next thought time to register. Choose the simplest performance that reads at delivery size.

- **Narration or listening.** React with a hold, glance or gesture. Never mouth the narrator’s or another speaker’s words.
- **Graphic, non-human or distant speakers.** Skip a human rig. For a cookie, draw a few icing mouth shapes. Change them on stressed sounds, hold between beats and let the pose carry the line.
- **Visible human speech.** Shape jaw, lips and cheeks independently. Close the lips for M, B and P. Round them for W. For detailed illustrated close-ups, read [Illustrated dialogue](references/illustrated-dialogue.md) to fit the drawing and direct contacts by hand. Local NVIDIA Audio2Face is optional. Never drive speech from volume alone.

Keep dialogue, effects, ambience and score separate. Use room tone and sound bridges. Leave space for silence. Check dialogue against the loudest cue.

## Build and verify the cut

Keep shot IDs stable. Use one frame rate, inclusive in frames and exclusive out frames. Convert absolute boundaries at the exact rate to prevent drift. At 24 fps and 48 kHz, frame 72 starts at sample 144000.

Keep local shot notes brief. Record the accepted take’s path and timecode, camera, action, cue and render path. Note reusable inputs, cost, what failed and why, and the next open test. Check completed jobs and recover pending ones by ID before rerunning.

Render shots independently. Preserve inputs, random seeds, dependency versions and build commands. Rebuild changed shots and their dependent transitions, captions and mix. Save each new cut separately.

- Decode the delivered file end to end. Confirm dimensions, rate, frame count, audio channels and duration against the timeline. Check captions against the final dialogue.
- Watch and listen through the final cut at delivery quality. Check framing, black edges, unintended holds, clipping, sync and continuity. Listen for rough edits, abrupt ambience changes and buried words.
- Deliver the requested review copy or master with its editable sources, sound tracks, captions, credits and rebuild instructions as applicable. Flag remaining limitations.

## Cut YouTube Shorts and Instagram Reels

For vertical edits, read [Cut a film into shorts](references/vertical-cuts.md) to select excerpts, recompose for phones, retime sound and captions and check each export. Keep the long cut intact.
