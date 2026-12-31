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

If the product is an app, the agent can rebuild its interface and film it like
an object. The camera glides from one feature to the next, each with a caption
of a few words, and the biggest change lands on a beat of the music. Bring a
track you have the rights to use.

For a command-line tool, library or API, the agent records the tool doing a
real task and builds the film from that recording. A bundled check compares
every line on screen with the recorded one, so a reworded result or an invented
number fails. Another check measures the finished file: whether each result
appears after its command, stays long enough to read, and is large enough where
you plan to show it, such as a README.

Say who speaks. A gingerbread character might glance at the oven and freeze
during narration. A few changes to its icing smile can carry its own lines.

For an illustrated human close-up, supply a clean voice take. The agent can
time lip sync by hand or start with an optional local NVIDIA Audio2Face model.

For a storybook film made from paintings, the agent asks the painter for
separate arms, bodies and places. A waving arm then turns at the shoulder like
a paper puppet, and nobody's hand or face stretches to fake the movement.

You can tie an action to a particular word or sound. If a character turns
two frames after the second bell, a new recording moves that turn while
her earlier glance stays put. For 3D scenes, the agent can check measurements
from the renderer for floating feet, hidden faces, cropped details and camera
collisions before spending time on the full render.

For feedback, point to a shot and timecode. Share the last cut you liked
and a frame that captures the look. The agent keeps full renders on disk
and notes what worked, what failed and what to try next.

## When to use it

Name the type of video, who will watch and how long it should run. The type
decides how the agent plans, films and checks it.

| Type of video | Ask for it like this |
| --- | --- |
| Product launch | Use $short-film to make a 30-second launch video for our redesigned sidebar. End on the new light theme. |
| Developer demo | Use $short-film to make a 15-second README demo of our CLI. Show it removing a stale branch, and use real output. |
| 3D product film | Use $short-film to make a 20-second film of our synthesizer. Move the camera around a 3D model and label the rear ports. |
| Painted storybook | Use $short-film to animate this watercolor scene. The painter can deliver the arms and bodies as separate layers. |
| Character dialogue | Use $short-film to animate this illustrated close-up to my voice recording. Keep her smile restrained. |
| Shorts and Reels | Use $short-film to cut this interview into three vertical videos. Each one should make sense on its own. |

Then describe the style in plain words. Say what the camera does, how fast it
moves, what the light and color feel like, and what the music does. For example,
this asks for a fast, polished app launch:

> Use $short-film to make a launch video for our app. Start close on one
> feature with the camera tilted, follow the click, then pull back fast to
> the whole window on the beat. Use dark backgrounds, colored light, short
> captions and upbeat electronic music. Show me an eight-second test first.

You can also share a video you like and say what you like about it, such as
its pace or its camera moves. The agent uses those qualities in original
scenes, with your own product and wording.

Unsure about one shot? Test it before committing to a full production.

> Use $short-film to test a ten-second shot of a pianist missing a note.
> Use my recording. Can we tell when she realizes her mistake? Try one
> change to her reaction and stop after one preview.

If viewers miss the wrong note, fix that first in the rough cut. In the
approved take, she glances at the keys. Compare it with a take where she
flinches, at normal speed with sound. If both show the moment equally
well, keep the glance.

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
A developer demo comes with its recording and the script that made it.

For a new film, share any approved artwork, recordings and constraints on
tools or spending. For recuts, supply the best available master. Separate
sound tracks and editable scenes make it easier to change a composition or
shorten a pause. The skill contains production guidance. Rendering and voice
tools run in your environment.

See [SKILL.md](https://github.com/filipgutica/filip-stack/blob/main/skills/short-film/SKILL.md)
for the production workflow and checks.
