"""Resolve shot-local sound cues and check measurements from a scene sampler."""
from fractions import Fraction
from math import isfinite


def cue_frames(fps, times, actions, length):
    """Map action names to zero-based frames using exact seconds and signed frame offsets."""
    rate = Fraction(fps)
    if rate <= 0:
        raise ValueError("Expected a positive frame rate")
    frames = {}
    for action, (cue, offset) in actions.items():
        if cue not in times:
            raise ValueError(f"{action}: missing cue {cue}")
        if not isinstance(offset, int):
            raise ValueError(f"{action}: expected a whole-frame offset")
        frame = round(Fraction(str(times[cue])) * rate) + offset
        if not 0 <= frame < length:
            raise ValueError(f"{action}: frame {frame} outside shot")
        frames[action] = frame
    return frames


def check_frame(frame, *, clearance, contacts, bounds, sight, tolerance=0.001):
    """Return all violations of the constraints intended for this frame."""
    def measure(value):
        if not isfinite(value):
            raise ValueError(f"{frame}: non-finite measurement")
        return value

    if measure(tolerance) < 0:
        raise ValueError("Expected a nonnegative tolerance")
    errors = []
    if measure(clearance) <= 0:
        errors.append(f"{frame}: camera collision")
    for name, gap in contacts.items():
        if abs(measure(gap)) > tolerance:
            errors.append(f"{frame}: {name} off surface")
    for name, box in bounds.items():
        left, top, right, bottom = map(measure, box)
        if not (0 <= left < right <= 1 and 0 <= top < bottom <= 1):
            errors.append(f"{frame}: {name} cropped")
    for name, (target, blocker) in sight.items():
        if measure(target) <= 0 or (blocker is not None and measure(blocker) < target - tolerance):
            errors.append(f"{frame}: {name} obscured")
    return errors
