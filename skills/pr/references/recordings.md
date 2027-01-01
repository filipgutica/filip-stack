# Recording artifacts

Use a short clip of the actual flow. Crop or mask private content before
uploading and keep labeled stills of the key states visible alongside the
recording.

## New Markdown artifact

Put a caption describing what moves and references to the stills in the
Markdown report. GitHub's CLI extension rewrites those local image links and
appends a native video player. It requires an authenticated GitHub CLI account
with write access to the repository. See the [extension's attachment docs](https://github.com/github/gh-pr-artifact#markdown-attachments).

```sh
gh extension install github/gh-pr-artifact
```

```sh
gh pr-artifact publish 'https://github.com/OWNER/REPO/pull/123' \
  --name screen-recording --body-file report.md \
  --attach before.png --attach after.png --attach recording.mp4
```

## Self-contained HTML artifact

Keep the original artifact number when updating an HTML report. Use a GIF
in an inline `<img>` so the preview only needs image loading. The converter
uses FFmpeg and takes the first 15 seconds. Trim to the important moment first.

```sh
node <skill-directory>/scripts/recording-data-url.mjs recording.mp4 > recording.url
```

On success, paste the URL from the file into the HTML image's `src`.
Use descriptive alt text and a collapsed `<details>` with a summary such
as **Show animated recording**, so reviewers can hide the motion. Keep the
labeled stills outside the disclosure. Publish or update the HTML through
the supporting-page steps in [SKILL.md](../SKILL.md).

The converter caps the GIF at 1 MiB before base64 encoding. On a size error,
trim or crop the clip and retry. Check the size of the entire HTML, including
stills. If publishing rejects it, reduce the media and retry. If the preview
cannot show motion, keep the labeled stills and report the playback gap.

## Verify after publishing

Open the linked artifact in GitHub's **Artifacts** tab. Play the video or
open **Show animated recording** and watch for the specific state change
named in the caption. Check that the labeled stills are visible without
starting playback. A loaded poster or a successful upload alone does not
confirm playback.
