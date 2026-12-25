#!/usr/bin/env python3
"""Check a developer demo: trace its on-screen text, then measure the finished file.

demo_check.py trace index.html
demo_check.py playback film.mp4 beats.json

Playback needs ffmpeg and ffprobe on PATH.
"""
import json
import subprocess
import sys
from fractions import Fraction
from html.parser import HTMLParser
from pathlib import Path

VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"}
MEDIA = {"img", "image", "video", "canvas", "iframe", "object", "embed"}
UNSEEN = {"script", "style", "title", "template"}
CHANGE = 24  # Gray levels of 255. Above encoder noise, below a visible step in type.
SPECK = 0.001  # Share of a region that must change. A keyframe alone can shift a few pixels.
WORDS_PER_SECOND = 3
MIN_HOLD = 1  # Seconds.
MIN_TYPE = 12  # Pixels from the top of the tallest letter to the lowest descender, as displayed.


class Page(HTMLParser):
    """Collect visible text by the outermost element that names its source or marks it a label."""

    def __init__(self):
        super().__init__()
        self.stack = []
        self.blocks = []
        self.loose = []
        self.media = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag in MEDIA:
            self.media.append(f"<{tag}> {attrs.get('src') or attrs.get('href') or ''}".strip())
        if tag in VOID:
            return
        owner = self.stack[-1][1] if self.stack else None
        if owner is None and ("data-source" in attrs or "data-editorial" in attrs):
            owner = {"source": attrs.get("data-source"), "text": ""}
            self.blocks.append(owner)
        self.stack.append((tag, owner))

    def handle_endtag(self, tag):
        if any(name == tag for name, _ in self.stack):
            while self.stack.pop()[0] != tag:
                pass

    def handle_data(self, data):
        if any(name in UNSEEN for name, _ in self.stack):
            return
        owner = self.stack[-1][1] if self.stack else None
        if owner is not None:
            owner["text"] += data
        elif data.strip():
            self.loose.append(" ".join(data.split()))


def source_line(root, source):
    path, _, number = source.rpartition(":")
    try:
        lines = (Path(root) / path).read_text(encoding="utf-8").splitlines()
        return lines[int(number) - 1] if int(number) > 0 else None
    except (OSError, ValueError, IndexError):
        return None


def trace(page, root):
    """Return (errors, items a person must judge) for a composition's HTML."""
    parser = Page()
    parser.feed(page)
    parser.close()
    errors = [f"no source: {text}" for text in parser.loose]
    review = []
    for block in parser.blocks:
        text = block["text"].strip("\n").rstrip()
        if block["source"] is None:
            review.append(text)
            if any(character.isdigit() for character in text):
                errors.append(f"label states a number: {text}")
            continue
        line = source_line(root, block["source"])
        if line is None:
            errors.append(f"{block['source']}: no such line for: {text}")
        elif text != line.rstrip():
            errors.append(f"{block['source']}: shows {text!r}, source says {line.rstrip()!r}")
    return errors, review + parser.media


def differs(one, other):
    return one != other and sum(abs(a - b) > CHANGE for a, b in zip(one, other)) > len(one) * SPECK


def movement(frames):
    """Return the first frame unlike the opening one and the first of the frames that match the last."""
    begins = next((index for index, frame in enumerate(frames) if differs(frame, frames[0])), None)
    if begins is None:
        return None
    settles = len(frames) - 1
    while not differs(frames[settles - 1], frames[-1]):
        settles -= 1
    return begins, settles


def type_height(frame, width):
    """Return the tallest run of rows that contain ink."""
    tallest = run = 0
    for start in range(0, len(frame), width):
        row = frame[start:start + width]
        run = run + 1 if max(row) - min(row) > CHANGE else 0
        tallest = max(tallest, run)
    return tallest


def check_beat(name, action, effect, width, rate, scale, read):
    """Check one beat's gray frames, cropped to the action and to one line of its effect."""
    acted, shown = movement(action), movement(effect)
    if not acted:
        return [f"{name}: action never shows"], {}
    if not shown:
        return [f"{name}: effect never shows"], {}
    if not differs(effect[-1], effect[0]):
        return [f"{name}: effect does not last"], {}
    measured = {
        "action": float(acted[0] / rate),
        "effect": float(shown[0] / rate),
        "hold": float((len(effect) - shown[1]) / rate),
        # With nothing new to read, a blank result is a line that went away: measure it before.
        "type": (type_height(effect[-1], width) or (0 if read else type_height(effect[0], width))) * scale,
    }
    errors = []
    if shown[0] <= acted[1]:
        errors.append(f"{name}: effect starts before its action ends")
    needed = max(MIN_HOLD, len(read.split()) / WORDS_PER_SECOND)
    if measured["hold"] < needed:
        errors.append(f"{name}: effect holds {measured['hold']:.1f} s, needs {needed:.1f} s")
    if measured["type"] < MIN_TYPE:
        errors.append(f"{name}: type is {measured['type']:.1f} px at delivery size, needs {MIN_TYPE}")
    return errors, measured


def probe(film):
    output = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
         "stream=width,height,avg_frame_rate", "-of", "json", film],
        check=True, capture_output=True, text=True).stdout
    stream = json.loads(output)["streams"][0]
    return stream["width"], stream["height"], Fraction(stream["avg_frame_rate"])


def region(film, box, size):
    """Decode one crop of every frame in gray. Rows keep their height so type can be measured."""
    x, y, w, h = box
    if min(x, y) < 0 or min(w, h) <= 0 or x + w > size[0] or y + h > size[1]:
        raise ValueError(f"region {box} is outside the {size[0]}x{size[1]} picture")
    width = min(w, 160)
    data = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", film, "-map", "0:v:0", "-fps_mode", "passthrough", "-vf",
         f"crop={w}:{h}:{x}:{y}:exact=1,scale={width}:{h}:flags=area,format=gray", "-f", "rawvideo", "-"],
        check=True, capture_output=True).stdout
    step = width * h
    return [data[at:at + step] for at in range(0, len(data), step)], width


def playback(film, plan):
    """Return (errors, measurements by beat) for a finished file."""
    *size, rate = probe(film)
    errors, report = [], {}
    if not plan["beats"]:
        raise ValueError("beats.json lists no beats")
    for beat in plan["beats"]:
        name = beat["name"]
        start, end = (round(Fraction(str(second)) * rate) for second in beat["window"])
        action, _ = region(film, beat["action"], size)
        effect, width = region(film, beat["effect"], size)
        if not 0 <= start < end <= len(effect):
            errors.append(f"{name}: window is outside the {float(len(effect) / rate):.1f} s film")
            continue
        found, measured = check_beat(name, action[start:end], effect[start:end], width, rate,
                                     plan["delivery_width"] / size[0], beat["read"])
        errors += found
        report[name] = {key: value + (float(start / rate) if key in ("action", "effect") else 0)
                        for key, value in measured.items()}
    return errors, report


def main(arguments):
    if len(arguments) == 2 and arguments[0] == "trace":
        page = Path(arguments[1])
        errors, review = trace(page.read_text(encoding="utf-8"), page.parent)
        for item in review:
            print(f"judge by eye: {item}")
    elif len(arguments) == 3 and arguments[0] == "playback":
        plan = json.loads(Path(arguments[2]).read_text(encoding="utf-8"))
        errors, report = playback(arguments[1], plan)
        for name, measured in report.items():
            print(f"{name}: " + ", ".join(f"{key} {value:.2f}" for key, value in measured.items()))
    else:
        print(__doc__, file=sys.stderr)
        return 2
    for error in errors:
        print(f"FAIL {error}")
    print(f"{len(errors)} problem(s)")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
