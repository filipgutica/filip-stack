"""Break the developer demo fixture one way per guard. Runs without a renderer or FFmpeg."""
import re
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "skills/short-film/scripts"))
from demo_check import check_beat, movement, trace

FIXTURE = Path(__file__).resolve().parent / "fixtures/developer-demo"
PAGE = (FIXTURE / "index.html").read_text(encoding="utf-8")


class TraceTest(unittest.TestCase):
    def errors(self, old, new):
        self.assertIn(old, PAGE)
        return trace(PAGE.replace(old, new, 1), FIXTURE)[0]

    def test_recorded_lines_pass_and_labels_are_listed_for_review(self):
        self.assertEqual(trace(PAGE, FIXTURE), ([], ["Before", "After"]))

    def test_reworded_output_fails(self):
        self.assertRegex(self.errors("restore: wtree new fix/login", "restored fix/login")[0], "session.txt:12")

    def test_part_of_a_line_fails_because_it_can_drop_a_qualifier(self):
        self.assertRegex(self.errors("$ wtree --no-pr clean --merged --yes", "$ wtree clean --yes")[0], "session.txt:10")

    def test_changed_spacing_fails_because_it_can_alter_a_command_or_column(self):
        self.assertRegex(self.errors("fix/login    0h", "fix/login 0h")[0], "session.txt:8")
        self.assertRegex(self.errors(">        restore", ">restore")[0], "session.txt:12")

    def test_unmarked_text_fails_even_beside_traced_lines(self):
        self.assertEqual(self.errors("</div>", "<b>Trusted by teams</b></div>"), ["no source: Trusted by teams"])

    def test_a_label_cannot_carry_a_number(self):
        self.assertEqual(self.errors(">After<", ">10x faster<"), ["label states a number: 10x faster"])

    def test_missing_line_or_file_fails(self):
        self.assertRegex(self.errors("session.txt:12", "session.txt:99")[0], "session.txt:99")
        self.assertRegex(self.errors("session.txt:12", "notes.txt:1")[0], "notes.txt:1")

    def test_highlight_inside_a_line_keeps_its_source(self):
        self.assertEqual(self.errors("--merged", "<mark>--merged</mark><br>"), [])

    def test_pictures_are_listed_because_their_text_cannot_be_read(self):
        page = PAGE.replace("</div>", '<img src="chart.png"></div>', 1)
        self.assertIn("<img> chart.png", trace(page, FIXTURE)[1])


class PlaybackTest(unittest.TestCase):
    """Frames are a 4 px wide strip, 40 rows high, with one line of type `size` rows tall."""

    def strip(self, ink, size=30):
        return b"".join(bytes([250, 250 - ink, 250, 250]) if row < size else bytes([250] * 4) for row in range(40))

    def beat(self, action=(10, 20), effect=(25, 28), frames=90, size=30, read="fix/login", scale=0.5):
        def region(start, end):
            steps = end - start
            return [self.strip(200 * max(0, min(steps, i - start)) // steps, size) for i in range(frames)]
        return check_beat("clean", region(*action), region(*effect), 4, 30, scale, read)

    def test_action_then_effect_then_hold_passes(self):
        errors, measured = self.beat()
        self.assertEqual(errors, [])
        self.assertAlmostEqual(measured["hold"], 61 / 30, places=1)
        self.assertEqual(measured["type"], 15)

    def test_effect_during_the_action_fails(self):
        self.assertEqual(self.beat(effect=(15, 18))[0], ["clean: effect starts before its action ends"])

    def test_missing_action_or_effect_fails(self):
        self.assertEqual(self.beat(action=(100, 101))[0], ["clean: action never shows"])
        self.assertEqual(self.beat(effect=(100, 101))[0], ["clean: effect never shows"])

    def test_hold_shorter_than_the_reading_time_fails(self):
        self.assertRegex(self.beat(read="one two three four five six seven eight nine")[0][0], "holds 2.1 s, needs 3.0 s")

    def test_a_result_that_flashes_and_reverts_fails(self):
        action = [self.strip(200 if i > 10 else 0) for i in range(90)]
        effect = [self.strip(200 if i == 25 else 0) for i in range(90)]
        self.assertEqual(check_beat("flash", action, effect, 4, 30, 0.5, "")[0], ["flash: effect does not last"])

    def test_slow_fade_counts_as_movement_until_it_settles(self):
        self.assertRegex(self.beat(effect=(25, 85))[0][0], "clean: effect holds 0")

    def test_a_few_keyframe_pixels_are_not_movement(self):
        still, speckled, letter = (bytes([0] * n + [250] * (12800 - n)) for n in (0, 4, 40))
        self.assertIsNone(movement([still, speckled, still]))
        self.assertEqual(movement([still, letter, letter, speckled]), (1, 3))

    def test_type_too_small_at_delivery_size_fails(self):
        self.assertRegex(self.beat(size=22)[0][0], "type is 11.0 px")

    def test_small_type_replacing_large_type_fails(self):
        action = [self.strip(200 if i > 10 else 0) for i in range(90)]
        effect = [self.strip(200, 8 if i > 20 else 30) for i in range(90)]
        self.assertRegex(check_beat("swap", action, effect, 4, 30, 0.5, "")[0][0], "type is 4.0 px")

    def test_a_result_too_faint_to_measure_fails(self):
        action = [self.strip(200 if i > 10 else 0) for i in range(90)]
        effect = [self.strip(20, 8) if i > 20 else self.strip(200) for i in range(90)]
        self.assertRegex(check_beat("faint", action, effect, 4, 30, 0.5, "Done")[0][0], "type is 0.0 px")

    def test_type_is_measured_before_a_line_disappears(self):
        action = [self.strip(200 if i > 10 else 0) for i in range(90)]
        effect = [self.strip(0 if i > 20 else 200) for i in range(90)]
        errors, measured = check_beat("gone", action, effect, 4, 30, 0.5, "")
        self.assertEqual((errors, measured["type"]), ([], 15))


if __name__ == "__main__":
    unittest.main()
