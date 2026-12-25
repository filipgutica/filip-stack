import { execFile } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

// Runs the check scroll-story ships against its live example, then against copies with one fault
// each, so the measurements it takes in a real browser are covered along with its verdicts.
const example = "public/examples/scroll-chart.html";
const storyCheck = (file: string, out: string) =>
  new Promise<{ code: number; output: string }>((done) => {
    execFile(
      process.execPath,
      ["../../skills/scroll-story/scripts/story-check.mjs", "--file", file, "--project", ".",
        "--widths", "390", "--themes", "light", "--settle", "0", "--out", out],
      (error, stdout, stderr) =>
        done({ code: error ? Number(error.code) : 0, output: stdout + stderr }),
    );
  });

test("the moving chart example passes the story check", async ({}, info) => {
  const { code, output } = await storyCheck(example, info.outputPath("shots"));
  expect(output).toMatch(/390-light: chart 1 checked/);
  expect(code, output).toBe(0);
});

const faults = [
  {
    name: "bars lag their numbers on a CSS transition",
    from: ".main .bar{",
    to: ".bar{transition:width .4s ease}.main .bar{",
    failure: /shows \d+ but its mark is/,
  },
  {
    name: "values only move forward",
    from: "const show = (at) => {",
    to: "let far = 0\nconst show = (at) => { at = far = Math.max(far, at)",
    failure: /shows 48 on the way down and 12 on the way up/,
  },
  {
    name: "reduced motion shows the first values",
    from: "rest: () => show(periods.length - 1)",
    to: "rest: () => show(0)",
    failure: /390-light-reduce: chart 1: .*with reduced motion, but motion ends on 12\|12\|8/,
  },
  {
    name: "the chart scrolls away while it changes",
    from: "position:sticky",
    to: "position:relative",
    failure: /changes while part of it is off screen/,
  },
];
for (const { name, from, to, failure } of faults)
  test(`the story check fails when ${name}`, async ({}, info) => {
    const page = readFileSync(example, "utf8");
    expect(page.split(from)).toHaveLength(2);
    const file = info.outputPath("fault.html");
    writeFileSync(file, page.replace(from, () => to));
    const { code, output } = await storyCheck(file, info.outputPath("shots"));
    expect(output).toMatch(failure);
    expect(code, output).toBe(1);
  });
