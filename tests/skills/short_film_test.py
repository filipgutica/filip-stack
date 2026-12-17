"""Test timing without dependencies. Set A2F_MODEL_DIR for the local CPU smoke test."""
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import unittest
import wave
from fractions import Fraction
from pathlib import Path


SCRIPT = Path(__file__).resolve().parents[2] / "skills/short-film/scripts/audio2face.py"
spec = importlib.util.spec_from_file_location("audio2face", SCRIPT)
face = importlib.util.module_from_spec(spec)
spec.loader.exec_module(face)


class ShortFilmTest(unittest.TestCase):
    def wav(self, pcm, channels=1, rate=48000):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        path = Path(tmp.name) / "line.wav"
        with wave.open(str(path), "wb") as out:
            out.setparams((channels, 2, rate, 0, "NONE", ""))
            out.writeframes(pcm)
        return path

    def test_frame_count_uses_unpadded_samples_at_the_exact_rate(self):
        fps = Fraction(24000, 1001)
        for samples, expected in [(6006, 3), (6007, 4)]:
            _, _, frames = face.read_take(self.wav(bytes(samples * 2)), fps)
            self.assertEqual(frames, expected)

    def test_cli_requests_a_picture_rate_for_undefined_audio_fps(self):
        result = subprocess.run(
            [sys.executable, "-B", SCRIPT, "line.wav", "line.npz", "--model", "model",
             "--identity", "Claire", "--keys", "line.json", "--fps", "0/0"],
            capture_output=True, text=True,
        )
        self.assertEqual(result.returncode, 2)
        self.assertIn("picture", result.stderr)

    def test_rejects_invalid_takes_before_resampling(self):
        for path in [self.wav(b""), self.wav(bytes(19200), channels=2),
                     self.wav(bytes(4), rate=1), self.wav(bytes(4), rate=999983)]:
            with self.subTest(path=path), self.assertRaisesRegex(ValueError, "mono PCM16"):
                face.read_take(path, 24)

    def test_keys_do_not_hold_into_preroll_or_listening_frames(self):
        keys = [[2, 0.5], [4, 1], [6, 0.25]]
        times = [-10, 1.9, 2, 3, 4, 6, 6.1, 8]
        self.assertEqual([face.weight(keys, t) for t in times],
                         [0, 0, 0.5, 0.75, 1, 0.25, 0, 0])
        self.assertEqual(face.weight([[0, 0.1], [3, 0]], 3), 0)

    def test_direction_cannot_address_the_wrong_take_or_channel(self):
        speech = [[0, 0], [5, 1]]
        face.validate_keys({"speech": speech, "joy": [[1, 0.1], [4, 0]]}, 6, ["joy"])
        for keys in [
            {"joy": speech}, {"speech": speech, "smile": speech},
            {"speech": speech, "joy": [[2, 0.4]]},
            {"speech": [[-1, 0], [2, 1]]}, {"speech": [[1, 0], [6, 1]]},
            {"speech": [[0, 0], [0, 1]]}, {"speech": [[0, 1.1]]},
        ]:
            with self.subTest(keys=keys), self.assertRaises(ValueError):
                face.validate_keys(keys, 6, ["joy"])

    @unittest.skipUnless(os.environ.get("A2F_MODEL_DIR"), "optional local Audio2Face model")
    def test_local_solve_preserves_the_take_clock_and_directed_rests(self):
        import numpy as np

        # A generated tone exercises the model without storing or sending a voice.
        tone = np.sin(2 * np.pi * 180 * np.arange(24001) / 48000)
        wav = self.wav((tone * 8192).astype("<i2").tobytes())
        out, keys = wav.with_suffix(".npz"), wav.with_suffix(".json")
        keys.write_text('{"speech":[[2,0.5],[5,1],[9,0.5]],"joy":[[2,0],[5,0.1],[9,0]]}')
        subprocess.run([sys.executable, "-B", SCRIPT, wav, out, "--model", os.environ["A2F_MODEL_DIR"],
                        "--identity", "Claire", "--fps", "24", "--keys", keys], check=True)
        with np.load(out, allow_pickle=False) as data:
            self.assertEqual(json.loads(str(data["metadata"]))["frames"], 13)
            self.assertEqual(data["upper"].shape, (13, 9, 3))
            self.assertTrue((data["upper"] != data["lower"]).any())
            for name in ("upper", "lower", "jaw_shift", "jaw_rotvec", "cheeks", "tongue_tip"):
                values = data[name]
                self.assertTrue(np.isfinite(values).all())
                self.assertFalse(values[:2].any() or values[10:].any(), name)
