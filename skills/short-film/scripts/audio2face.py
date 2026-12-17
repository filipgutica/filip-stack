#!/usr/bin/env python3
"""Fit one dry voice take to local Audio2Face-3D v3.0 motion controls."""
import argparse
import hashlib
import json
import math
from fractions import Fraction
from pathlib import Path
import wave


REVISION = "b74132732fd9a9d29b237bec193ded64c9745e91"
SHA256 = {
    "network.onnx": "db47c2701ca849de443c9e9f25657210f829a74fc458ee6fed603a8a501253a8",
    "network_info.json": "5524cdbe96a6bc89c78f06f32ae959e2302c50c663f407cb2b392c0ecac5975d",
    "bs_skin_Claire.npz": "bcb1fde2c7384fe9ec3cf9932b0fdeeda01fe4a1e42bba3817bba14e7f1716d3",
    "model_data_Claire.npz": "4f05331263fa609321335e55c20922f4d6709d33160d368c3b537f019429ea4f",
    "model_data_James.npz": "23f653f88fceddda3ae137a7c2199a59ed36822f7f9681234eaad38ba7d753f3",
    "model_data_Mark.npz": "8843a3a6599b263fd368ff445f4c7a9f9b4454f739271560004d1589693886cf",
}
HZ, RATE, SEED = 16000, 60, 513


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def read_take(path, fps):
    with wave.open(str(path), "rb") as take:
        rate, count = take.getframerate(), take.getnframes()
        # A corrupt rate can make the resampling filter larger than the take.
        if (take.getnchannels() != 1 or take.getsampwidth() != 2
                or not count or not 8000 <= rate <= 192000):
            raise ValueError("Use a nonempty mono PCM16 WAV at 8–192 kHz")
        pcm = take.readframes(count)
        if len(pcm) != 2 * count:
            raise ValueError("Truncated WAV data")
    return pcm, rate, math.ceil(count * fps / rate)


def validate_keys(keys, frames, emotions):
    if not isinstance(keys, dict) or "speech" not in keys:
        raise ValueError("Key the speech weight, including rests")
    for name, points in keys.items():
        if name != "speech" and name not in emotions:
            raise ValueError(f"Unknown channel {name}. Choose speech or {', '.join(emotions)}")
        if not isinstance(points, list) or not points:
            raise ValueError(f"{name} needs [frame, strength] pairs")
        if name != "speech" and len(points) < 2:
            raise ValueError(f"Give {name} at least two keys so the 60 Hz model can sample it")
        last = -1
        for point in points:
            if (not isinstance(point, list) or len(point) != 2 or type(point[0]) is not int
                    or not last < point[0] < frames or type(point[1]) not in (int, float)
                    or not 0 <= point[1] <= 1):
                raise ValueError(f"{name} needs increasing frames 0..{frames - 1} and strengths 0..1")
            last = point[0]


def weight(keys, frame):
    """Interpolate inside the directed beat. Never hold either endpoint into a rest."""
    if frame < keys[0][0] or frame > keys[-1][0]:
        return 0.0
    for (start, a), (end, b) in zip(keys, keys[1:]):
        if frame <= end:
            mix = (frame - start) / (end - start)
            return (1 - mix) * a + mix * b
    return keys[-1][1]


def landmarks(model, profile):
    """Register shared vertex indices on Claire, then measure the selected face."""
    import numpy as np

    with np.load(model / "model_data_Claire.npz", allow_pickle=False) as data:
        skin = data["neutral_skin"].astype(float)
    with np.load(model / "bs_skin_Claire.npz", allow_pickle=False) as probe:
        opening = probe["jawOpen"][:, 1]
    # The open-jaw probe separates the two rims even where they touch at rest.
    x, y, z = skin.T
    rims = []
    for mask in (opening > -0.63, opening < -1.25):
        for u in np.linspace(-1.91, 2.24, 9):
            bend = ((u - 0.14) / 2.33) ** 2
            cost = (((x - u) / 0.15) ** 2 + ((y - 140.23 + 0.19 * bend) / 0.075) ** 2
                    + ((z - 4.06 + 1.06 * bend) / 0.36) ** 2)
            indices = np.argsort(np.where(mask, cost, np.inf))[:5]
            rims.append((indices, np.exp(-0.25 * cost[indices])))
    cheeks = [np.argsort(np.linalg.norm(skin - p, axis=1))[:36]
              for p in [(-3.89, 142.55, 3.36), (4.29, 142.24, 3.46)]]
    corners = [np.argmin(np.linalg.norm(skin - p, axis=1))
               for p in [(-2.14, 140.06, 3.14), (2.36, 140.02, 3.05)]]
    with np.load(profile, allow_pickle=False) as data:
        corner_a, corner_b = data["neutral_skin"][corners].astype(float)
        tongue = data["neutral_tongue"][:, 2]
        jaw = data["neutral_jaw"] - (corner_a + corner_b) / 2
        return (rims, cheeks, tongue > np.percentile(tongue, 85),
                jaw, np.linalg.norm(corner_a - corner_b))


def predict(session, audio, params, identity, fps, keys):
    """Carry state across overlapping seconds. Only the middle 30 frames are usable."""
    import numpy as np

    steps = params["num_diffusion_steps"]
    names = params["identities"]
    channels = {params["emotions"].index(k): v for k, v in keys.items() if k != "speech"}
    inputs = {
        "identity": np.eye(len(names), dtype="f")[[names.index(identity)]],
        "input_latents": np.zeros((steps, params["num_gru_layers"], 1, params["gru_latent_dim"]), "f"),
        "noise": np.random.default_rng(SEED).standard_normal((1, steps + 1, RATE, 88831), dtype="f"),
    }
    padded = np.pad(audio, HZ)
    for start in range(-HZ, len(audio), HZ // 2):
        ticks = start * RATE // HZ + 15 + np.arange(30)
        # Frame zero is centred half an exposure after the original WAV starts.
        frames = (ticks - RATE // 2 + 0.5) * float(fps) / RATE - 0.5
        emotion = np.zeros((1, 30, len(params["emotions"])), "f")
        for channel, points in channels.items():
            emotion[0, :, channel] = [weight(points, t) for t in frames]
        inputs["emotion"] = emotion
        inputs["window"] = padded[None, start + HZ:start + 2 * HZ]
        output, inputs["input_latents"] = session.run(["prediction", "output_latents"], inputs)
        keep = (ticks >= 0) & (ticks < len(audio) * RATE // HZ)
        if keep.any():
            yield output[0, 15:45][keep]


def controls(blocks, markers, fps, drive):
    import numpy as np
    from scipy.interpolate import PchipInterpolator
    from scipy.ndimage import gaussian_filter1d
    from scipy.spatial.transform import Rotation

    rims, cheeks, tip, jaw, width = markers
    # Retain just the landmarks from each block, in native head axes.
    landmarks_by_block = []
    for block in blocks:
        skin = block[:, :72006].reshape(len(block), -1, 3)
        tongue = block[:, 72006:88812].reshape(len(block), -1, 3)
        lips = [np.average(skin[:, ids], axis=1, weights=w) for ids, w in rims]
        landmarks_by_block.append(np.concatenate([
            np.stack(lips, axis=1), skin[:, cheeks].mean(axis=2),
            tongue[:, tip].mean(axis=1, keepdims=True), block[:, 88812:88827].reshape(-1, 5, 3)
        ], axis=1))

    raw = np.concatenate(landmarks_by_block)
    # Estimate rest in the first 10 ticks of the 30-tick lead, away from speech.
    times = RATE // 2 + (np.arange(len(drive)) + 0.5) * RATE / float(fps) - 0.5
    filtered = gaussian_filter1d(raw, 0.79, axis=0)
    filtered[:, 18:20] = gaussian_filter1d(raw[:, 18:20], 2.25, axis=0)
    rest = filtered[:10].mean(axis=0)
    samples = PchipInterpolator(np.arange(len(raw)), filtered)(times)
    delta = (samples - rest) / width
    # Fit the five anchors about their centroid. The drawing supplies the hinge.
    base = jaw + rest[-5:]
    rotations, errors = [], []
    for pose in jaw + samples[:, -5:]:
        rotation, error = Rotation.align_vectors(pose - pose.mean(0), base - base.mean(0))
        rotations.append(rotation.as_rotvec())
        errors.append(error / math.sqrt(len(jaw)) / width)
    tracks = dict(upper=delta[:, :9], lower=delta[:, 9:18], cheeks=delta[:, 18:20],
                  tongue_tip=delta[:, 20], jaw_shift=delta[:, -5:].mean(axis=1),
                  jaw_rotvec=np.asarray(rotations))
    # Gate last. Smoothing a held listening pose must never reopen the mouth.
    for name, values in tracks.items():
        if not np.isfinite(values).all():
            raise ValueError(f"Non-finite motion in {name}")
        tracks[name] = (values * drive.reshape((-1,) + (1,) * (values.ndim - 1))).astype("f")
    return tracks, dict(jaw_center_widths=(base.mean(0) / width).tolist(),
                        max_jaw_fit_rms_widths=max(errors))


def solve(args):
    pcm, rate, frames = read_take(args.wav, args.fps)
    profile = f"model_data_{args.identity}.npz"
    for name in dict.fromkeys(["network_info.json", "network.onnx", "bs_skin_Claire.npz",
                               "model_data_Claire.npz", profile]):
        if digest(args.model / name) != SHA256[name]:
            raise ValueError(f"Expected {name} from Audio2Face-3D v3.0 revision {REVISION}")
    params = json.loads((args.model / "network_info.json").read_text())["params"]
    keys = json.loads(args.keys.read_text())
    validate_keys(keys, frames, params["emotions"])

    import numpy as np
    import onnxruntime as ort
    from scipy.signal import resample_poly

    mono = np.frombuffer(pcm, dtype="<i2").astype("f") / 32768
    audio = resample_poly(mono, HZ, rate).astype("f")
    half = HZ // 2
    audio = np.pad(audio, (half, half + (-len(audio)) % half))
    session = ort.InferenceSession(str(args.model / "network.onnx"), providers=["CPUExecutionProvider"])
    blocks = predict(session, audio, params, args.identity, args.fps, keys)
    drive = np.array([weight(keys["speech"], i) for i in range(frames)])
    data, fit = controls(blocks, landmarks(args.model, args.model / profile), args.fps, drive)
    meta = dict(revision=REVISION, runtime=ort.__version__, seed=SEED, identity=args.identity,
                source_sha256=digest(args.wav), fps=str(args.fps), frames=frames, keys=keys, **fit)
    with args.out.open("xb") as stream:
        np.savez_compressed(stream, metadata=json.dumps(meta, allow_nan=False), **data)
    print(f"{frames} frames at {args.fps} fps, max jaw fit RMS {fit['max_jaw_fit_rms_widths']:.4g} mouth widths")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("wav", type=Path, help="isolated mono PCM16 WAV")
    parser.add_argument("out", type=Path, help="new .npz file")
    parser.add_argument("--model", type=Path, required=True, help="local pinned model directory")
    parser.add_argument("--identity", choices=["Claire", "James", "Mark"], required=True)
    parser.add_argument("--keys", type=Path, required=True, help="speech and optional expression keys in JSON")
    parser.add_argument("--fps", required=True, help="picture rate, e.g. 24 or 24000/1001")
    args = parser.parse_args()
    try:
        args.fps = Fraction(args.fps)
    except (ValueError, ZeroDivisionError):
        parser.error("Use the picture frame rate, e.g. 24 or 24000/1001")
    if not 1 <= args.fps <= RATE or args.out.suffix != ".npz" or args.out.exists():
        parser.error("Choose a rate from 1 to 60 fps and an unused .npz output")
    try:
        solve(args)
    except EOFError:
        parser.error("Incomplete WAV header")
    except (ImportError, OSError, ValueError, wave.Error) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
