# Product launch films

Use this for a short launch or feature film that shows a product's interface. The style is a moving camera, depth, short captions and music, adjusted to the brief. For a tool whose viewers should repeat the commands, use [Developer demos](developer-demos.md) instead. Its fixed stage suits teaching. This one suits showing off a change.

## Keep the claim true

- Build the interface from the product's own source, tokens and wording, or record it. Show only features that ship. Tell the user which parts are rebuilt.
- Fill it with invented, neutral content. Leave out real names, private projects and third-party logos you have no permission to use.
- Learn framing, pacing and light from a reference film. Do not copy its scenes, captions or music.

## Plan on the beat

- Give each feature one clear action and enough time to see its consequence. Put a caption of a few words beside the action, at about the same height, so nobody has to choose where to look.
- Choose the music first and note its tempo, bars and biggest hit. At 96 BPM a beat is 0.625 s and a four-beat bar is 2.5 s. Write times as beats in the timeline, so a new tempo moves everything.
- Put the click on a downbeat and the largest reveal on the biggest hit. Finish the camera move before the reveal begins. A short drop in the music just before it makes the hit larger.
- Time the strongest visible moment of the reveal to the hit, not its first frame. Start a wipe early, so it uncovers the feature the beat is about on the hit. For a change across the whole window, such as a theme, that is the middle of the window. Then hold long enough to read.
- Use music the user has the rights to. For a test, synthesize a simple track and keep music and effects as separate files.

## Move one camera

- Treat the interface as one object in a 3D scene. Describe each framing by the interface point it centers, where that point sits on screen, the scale and the tilt. Move between framings instead of cutting.
- Nest two groups: one for planned moves and one for a slow drift that never stops. The frame then stays alive while people read.
- Keep a moving subject readable. If a row moves to a group outside the close-up, keep the row nearly still on screen: give the camera and the row the same start, duration and easing, so the list slides past it and the group arrives. Then slide the row behind the group's solid edge. A fade leaves two labels on top of each other.
- Tilt close-ups by about 10 to 15 degrees. Flatten to about 5 for the full window.
- When a shot shows the whole interface, zoom in until the window nearly fills the frame, about 85 to 90% of its width in a 16:9 film. Leave a thin, even margin, plus just enough room above or below the window for a short caption. Keep the caption and every window edge in frame while the camera drifts. Build the window at about the film's aspect ratio, or its height stops the zoom while the sides stay empty.
- Build the interface large, about 2400 px wide for a 1080p film, and scale it down. Enlarging a small one blurs its text.

## Add depth and light

- Choose one light source with a recognizable shape. Show it behind the window, along the nearest window edge and as a faint tint on the surface, and let it shift as the camera moves. A little static grain hides banding in dark gradients.
- Blur the parts of the interface the beat is not about. Bring them into focus as the camera pulls back.
- A dark interface on a dark background needs a thin light edge.
- For a before and after, stack both versions and wipe between them with a bright edge. Give both versions an opaque background and their own stacking context (`isolation: isolate`), or the lower one shows through. Clip the upper one to make the wipe. Hide the lower one after the wipe.
- Raise the cursor slightly toward the camera, or it sinks into a tilted window. Keep its tip on the control and off the label.

## Blur fast motion

When the camera holds still and only flat elements slide, set `data-motion-blur="on"` on the HyperFrames composition root, including for the final render. Its default filter streaks sliding elements but merely softens turns and zooms. The opt-in capture tier streaks those too, but needs browser support and loses anything in front of a moving element. When the camera itself moves fast, average extra frames instead:

1. Copy the composition without audio or `data-motion-blur` and make it four times longer. Add its timeline to a new paused one that you register instead: `gsap.timeline({ paused: true }).add(tl.paused(false).timeScale(1 / 4), 0)`. A nested timeline left paused renders frozen.
2. Render the copy at 240 fps. A 60 fps film then has 16 samples for each frame.
3. Average eight of each 16, which matches a 180-degree shutter, and add the sound at normal speed.

```sh
ffmpeg -i slow.mp4 -i mix.wav -filter_complex "[0:v]tmix=frames=8,select='eq(mod(n\,16)\,7)',setpts=N/60/TB[v]" -map "[v]" -map 1:a -r 60 -c:v libx264 -crf 16 -pix_fmt yuv420p film.mp4
```

Inspect the fastest frame of each move. Separate copies of text mean too few samples. The slow copy takes several times longer to render, so judge timing on the normal one first.

## Prove it, then extend

First make about eight seconds with one close-up, one change and one reveal on a hit. Look at stills from the close-up, mid-move, the hit and the hold. Then measure the hit in the sound and the strongest visible moment in the picture. For a wipe between dark and light across the whole window, that is the frame where brightness changes fastest. Otherwise use the frame where the feature is uncovered. They should fall within two frames of each other.

Run HyperFrames' `check` before each render and read its report. It includes `lint` and catches script errors, which render a blank film. Small type is acceptable in the full-window view only when nobody needs to read it.

Watch once at normal speed with sound, then once muted on a phone-sized view. Can you name each feature without the captions? If you can only sample frames, say that nobody has watched the pacing.
