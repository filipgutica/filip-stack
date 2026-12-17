---
related: [scroll-story]
---

## What it does

Start with a story, a product you can demonstrate, or footage you already have.
Tell the agent who will watch, where they will watch and how far to take the
work. A rough cut is enough to judge the timing. A finished film also needs
a sound mix, captions and a playback check.

For a product launch, the agent can use [Baku](https://github.com/anomalyco/baku)
to animate a 3D model of the product and [HyperFrames](https://github.com/heygen-com/hyperframes)
to add labels over the shot. You can then change a label without rendering
the model again.

Say who speaks. A gingerbread character might glance at the oven and freeze
during narration. A few changes to its icing smile can carry its own lines.

For an illustrated human close-up, supply a clean voice take. The agent can
time lip sync by hand or start with an optional local NVIDIA Audio2Face model.

For feedback, point to a shot and timecode. The agent can show a short clip
or a detail of the frame while keeping full-quality renders on disk.

## When to use it

Use it to test a difficult shot before committing to a full production.

> Use $short-film to test a ten-second shot of a pianist missing a note.
> Keep the camera close enough to see the key go down. Use the recording I
> supplied and show me the test before making the rest of the film.

Look for the finger touching the key on the beat and the pianist reacting
afterward. You can change the angle or timing while only one shot needs work.
If the shot works, ask the agent to use the same scene for the next take.

## How it works

For an existing film, start with the master and say what each viewer should see.

> Use $short-film to turn this workshop tour into two vertical cuts for
> YouTube Shorts and Instagram Reels. Show one repair in each. Keep the
> original narration and give me the source timecodes.

A wide shot might fit the mechanic or the broken part on a phone, but lose
the connection between them. The agent can keep the voice running over a
close-up of the part. Each cut gets its own caption timing, so viewers can
follow it with sound off.

## What you get

A production request gives you a review copy and editable sources. For a
vertical recut, you also get a list of the original time ranges for each clip.

For a new film, share any approved artwork, recordings and constraints on
tools or spending. For recuts, supply the best available master. Separate
sound tracks and editable scenes make it easier to change a composition or
shorten a pause. The skill contains production guidance. Rendering and voice
tools run in your environment.

See [SKILL.md](https://github.com/filipgutica/filip-stack/blob/main/skills/short-film/SKILL.md)
for the production workflow and checks.
