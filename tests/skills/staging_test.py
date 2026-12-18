"""Run without a renderer or a recorded voice."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "skills/short-film/scripts"))
from staging import cue_frames, check_frame


class StagingTest(unittest.TestCase):
    def test_retime_only_the_action_on_the_second_bell(self):
        times = {"bell1": "0.1", "bell2": "2.002"}
        actions = {"look": ("bell1", -1), "turn": ("bell2", 2)}
        self.assertEqual(cue_frames("24000/1001", times, actions, 80), {"look": 1, "turn": 50})
        times["bell2"] = "2.5025"
        self.assertEqual(cue_frames("24000/1001", times, actions, 80), {"look": 1, "turn": 62})

    def test_missing_cue_and_out_of_shot_action_are_not_guessed(self):
        with self.assertRaisesRegex(ValueError, "bell"):
            cue_frames(24, {}, {"turn": ("bell", 0)}, 48)
        for offset in (-25, 24):
            with self.assertRaisesRegex(ValueError, "turn"):
                cue_frames(24, {"bell": 1}, {"turn": ("bell", offset)}, 48)

    def test_reports_failed_constraints_together_at_the_bad_frame(self):
        failures = check_frame(12, clearance=-0.01, contacts={"heel": 0.02},
                               bounds={"hand": (-0.1, 0, 1, 1)}, sight={"eyes": (2, 1)})
        self.assertEqual(failures, ["12: camera collision", "12: heel off surface",
                                    "12: hand cropped", "12: eyes obscured"])

    def test_contact_within_tolerance_passes_and_larger_gap_fails(self):
        self.assertEqual(check_frame(13, clearance=0.1, contacts={"toe": -0.001},
                                     bounds={"face": (0, 0, 1, 1)}, sight={"eyes": (2, 2)}), [])
        self.assertEqual(check_frame(14, clearance=0.1, contacts={"toe": -0.01},
                                     bounds={}, sight={"eyes": (2, None)}), ["14: toe off surface"])

    def test_missing_measurements_cannot_pass_as_clear(self):
        with self.assertRaises(ValueError):
            check_frame(2, clearance=float('nan'), contacts={}, bounds={}, sight={})
