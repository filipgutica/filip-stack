import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import stack


class Gates(unittest.TestCase):
    def test_path_query(self):
        with patch.object(
            stack, "run", return_value=json.dumps([{"sha": "a" * 40}])
        ) as command:
            self.assertTrue(stack.unchanged(("owner/repo", "folder/file", "a" * 12)))
            command.assert_called_once_with(
                "gh", "api", "repos/owner/repo/commits?per_page=1&path=folder%2Ffile"
            )

    def test_upstream(self):
        with patch.object(stack, "api") as api:
            baseline = "a" * 12
            api.return_value = [{"sha": "a" * 40}]
            self.assertTrue(stack.unchanged(("a/b", None, baseline)))
            api.return_value = [{"sha": "b" * 40}]
            self.assertFalse(stack.unchanged(("a/b", None, baseline)))
            self.assertTrue(stack.unchanged(("a/b", "folder", baseline)))
            api.side_effect = [[{"sha": "b" * 40}], [{"sha": "c" * 40}]]
            self.assertFalse(stack.unchanged(("a/b", "folder", baseline)))
        with self.assertRaises(ValueError):
            list(stack.notices("Unknown notice"))

    def test_daily(self):
        with patch.object(stack, "sweep_clear", return_value=False):
            self.assertFalse(stack.idle("release"))
        with (
            patch.object(stack, "sweep_clear", return_value=True),
            patch.object(stack, "api") as api,
            patch.object(stack, "git", return_value="a" * 40),
        ):
            api.return_value = [{"head": {"ref": "release-please--main"}}]
            self.assertFalse(stack.idle("release"))
            for kind in ("release", "upstream"):
                with patch.object(stack, kind + "_idle", return_value=True):
                    api.side_effect = [[], {"sha": "a" * 40}]
                    self.assertTrue(stack.idle(kind))
            api.side_effect = TimeoutError
            self.assertFalse(stack.should_skip("release"))

    def test_release(self):
        with (
            tempfile.TemporaryDirectory() as folder,
            patch.object(stack, "BREW", Path(folder)),
            patch.object(stack, "api") as api,
            patch.object(stack, "git") as git,
            patch.object(stack, "run") as run,
        ):
            formula = (
                Path(folder)
                / "Homebrew/Library/Taps/filipgutica/homebrew-tap/Formula/filip-stack.rb"
            )
            formula.parent.mkdir(parents=True)
            formula.write_text(
                'url "https://github.com/filipgutica/filip-stack/archive/refs/tags/cli-v1.2.0.tar.gz"'
            )
            releases = [
                dict(tag_name=t, draft=False, prerelease=False)
                for t in ["v1.0.0", "cli-v1.2.0"]
            ]
            good = {"workflow_runs": [dict(head_sha="main", conclusion="success")]}
            api.side_effect = [releases]
            git.side_effect = ["unreleased-cli-change"]
            self.assertFalse(stack.release_idle("main"))
            for success, version, body, ci in [
                (True, "1.2.0", "docs: note", good),
                (False, "1.1.0", "docs: note", good),
                (False, "1.2.0", "fix: missing", good),
                (
                    False,
                    "1.2.0",
                    "docs: note",
                    {"workflow_runs": [dict(head_sha="main", conclusion="failure")]},
                ),
            ]:
                api.side_effect = [
                    releases,
                    {"sha": "a" * 40},
                    ci,
                    good,
                    good,
                    [],
                    {"sha": "local"},
                ]
                git.side_effect = ["", "", body, "local"]
                run.side_effect = [
                    folder + "/bin/filip-stack",
                    version,
                    "filip-stack 1.1.0 1.2.0",
                ]
                self.assertEqual(stack.release_idle("main"), success)


if __name__ == "__main__":
    unittest.main()
