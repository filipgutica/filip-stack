"""WSL gate. Only an explicit skip result suppresses a scheduled run."""

import json
import os
import re
import sqlite3
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urlencode

HOME = Path.home()
ROOT = HOME / "code/filip-stack"
REPO = "filipgutica/filip-stack"
TAP = "filipgutica/homebrew-tap"
BREW = Path("/home/linuxbrew/.linuxbrew")
os.environ["PATH"] = f"{os.environ['PATH']}:{BREW}/bin:{HOME}/.local/bin"
os.environ["GH_PROMPT_DISABLED"] = "1"


def run(*args):
    return subprocess.check_output(args, cwd=ROOT, text=True, timeout=9).strip()


def api(repo, endpoint, **params):
    url = f"repos/{repo}/{endpoint}"
    if params:
        url += "?" + urlencode(params)
    return json.loads(run("gh", "api", url))


def git(*args):
    return run("git", *args)


def sweep_clear(title):
    # Look up past runs by task ID, even if the user renamed their threads.
    db = HOME / ".t3/userdata/statev2.sqlite"
    with sqlite3.connect(db.as_uri() + "?mode=ro", uri=True, timeout=2) as conn:
        rows = conn.execute(
            """
          SELECT DISTINCT json_extract(t.payload_json,'$.worktreePath'),
            json_extract(t.payload_json,'$.branch'),json_extract(t.payload_json,'$.settledAt')
          FROM scheduled_tasks s JOIN orchestration_v2_projection_messages m
            ON json_extract(m.payload_json,'$.scheduledTaskId')=s.task_id
          JOIN orchestration_v2_projection_threads t ON t.thread_id=m.thread_id
          WHERE s.title=? AND m.role='user'""",
            (title,),
        ).fetchall()
    branches = set(
        git("for-each-ref", "--format=%(refname:short)", "refs/heads").splitlines()
    )
    worktrees = git("worktree", "list", "--porcelain").splitlines()
    return bool(rows) and all(
        settled
        and path
        and branch
        and branch not in branches
        and "worktree " + path not in worktrees
        and not os.path.lexists(path)
        for path, branch, settled in rows
    )


def notices(text):
    blocks = re.split(r"^Source: ", text, flags=re.M)
    if len(blocks) < 2 or len(blocks) - 1 != text.count("Baseline:"):
        raise ValueError("unknown notice format")
    for block in blocks[1:]:
        url, *lines = block.splitlines()
        match = re.fullmatch(
            r"https://github.com/([\w.-]+/[\w.-]+)(?:/tree/main/(.+))?", url
        )
        repo, path = match.groups()
        if any(part in (".", "..") for part in repo.split("/")):
            raise ValueError("invalid repository")
        if lines[0].startswith("Tracked path:"):
            if path:
                raise ValueError("ambiguous path")
            path = re.fullmatch(r"Tracked path: `([^`]+)`", lines.pop(0))[1]
        baseline = re.match(r"Baseline: `([0-9a-f]{10,40})`", lines[0])[1]
        yield repo, path, baseline


def unchanged(source):
    repo, path, baseline = source

    def latest(**query):
        sha = api(repo, "commits", per_page=1, **query)[0]["sha"]
        if not re.fullmatch("[0-9a-f]{40}", sha):
            raise ValueError("invalid revision")
        return sha

    if not path:
        return latest().startswith(baseline)
    head = latest(path=path)
    return head.startswith(baseline) or head == latest(path=path, sha=baseline)


def upstream_idle(main):
    paths = git("ls-tree", "-r", "--name-only", main).splitlines()
    sources = [
        s
        for p in paths
        if p.split("/")[-1] == "THIRD_PARTY_NOTICES.md"
        for s in notices(git("show", main + ":" + p))
    ]
    if not sources:
        return False
    with ThreadPoolExecutor(max_workers=5) as pool:
        return all(pool.map(unchanged, sources))


def release_idle(main):
    releases = api(REPO, "releases", per_page=100)
    tags = [r["tag_name"] for r in releases if not r["draft"] and not r["prerelease"]]
    plugin, cli = [
        next(t for t in tags if re.fullmatch(prefix + r"\d+\.\d+\.\d+", t))
        for prefix in ("v", "cli-v")
    ]
    # CLI releases have a separate tag and may lag the plugin version.
    if git("log", "-1", "--format=%H", cli + ".." + main, "--", "cli"):
        return False
    tag_sha = api(REPO, "commits/" + plugin)["sha"]
    if not re.fullmatch("[0-9a-f]{40}", tag_sha):
        return False
    git("merge-base", "--is-ancestor", tag_sha, main)
    # Only unambiguously non-releasing commits may follow the published tag.
    for body in git("log", "--format=%B%x00", tag_sha + ".." + main).split("\0"):
        if body.strip() and (
            not re.match(r"^(chore|docs|test|ci)(\([^)]+\))?: ", body.strip())
            or "BREAKING" in body
            or "revert" in body.lower()
        ):
            return False
    revision = main
    if (
        main == tag_sha
        and git("show", "-s", "--format=%s", main)
        == f"chore(release): {plugin[1:]} [skip ci]"
    ):
        revision = git("rev-parse", main + "^")
    for workflow in ("ci", "release", "cli"):
        runs = api(
            REPO,
            f"actions/workflows/{workflow}.yml/runs",
            branch="main",
            event="push",
            per_page=1,
        )
        job = runs["workflow_runs"][0]
        if job["head_sha"] != revision or job["conclusion"] != "success":
            return False
    if api(TAP, "pulls", state="open", per_page=1) != []:
        return False
    formula = "Formula/filip-stack.rb"
    tap = BREW / "Homebrew/Library/Taps/filipgutica/homebrew-tap"
    local = tap / formula
    return (
        api(TAP, "contents/" + formula)["sha"] == git("hash-object", str(local))
        and f'/refs/tags/{cli}.tar.gz"' in local.read_text()
        and Path(run("which", "filip-stack")) == BREW / "bin/filip-stack"
        and run("filip-stack", "--version") == cli[5:]
        and cli[5:] in run("brew", "list", "--versions", "filip-stack").split()[1:]
    )


def idle(kind):
    title = {"release": "Daily release-and-refresh", "upstream": "Daily upstream-sync"}[
        kind
    ]
    if not sweep_clear(title):
        return False
    pulls = api(REPO, "pulls", state="open", base="main", per_page=100)
    if not isinstance(pulls, list) or len(pulls) >= 100:
        return False
    for pull in pulls:
        if kind == "release" and pull["head"]["ref"].startswith("release-please"):
            return False
        if kind == "upstream" and "upstream sync" in pull["title"].lower():
            return False
    main = api(REPO, "commits/main")["sha"]
    if not re.fullmatch("[0-9a-f]{40}", main) or git("rev-parse", "HEAD") != main:
        return False
    return upstream_idle(main) if kind == "upstream" else release_idle(main)


def should_skip(kind):
    try:
        return idle(kind)
    except Exception as err:
        print("Check incomplete:", type(err).__name__, file=sys.stderr)
        return False


if __name__ == "__main__":
    print("skip" if should_skip(sys.argv[1]) else "run")
