<script setup lang="ts">
import PillarTags from "./PillarTags.vue";

// Figure 1 answers "when does each piece run": the path one code change takes,
// from the agent's first step to merge. Setup comes before the path, and
// maintenance runs on its own schedule, so both sit outside the numbered list.
// The path is the page's pinned scrollytelling: the stage list stays in view
// while each stage's text scrolls past, and useScrollStory marks the stage
// being read; every step stays at full contrast. Without JavaScript every
// stage stays readable.
const setup = {
  label: "Before any change",
  text: "You, or an agent you ask, set up what the path relies on: one command that installs and starts the app with sample data, the check command, tests, deny rules, and the instruction files.",
  pillars: [6, 2, 3, 7, 4, 1],
};
const path = [
  { stage: "The agent starts", who: "The host", what: "Loads the instruction files it is set up to read, such as AGENTS.md, and skill descriptions.", pillars: [4] },
  { stage: "It edits and runs commands", who: "Sandbox, deny rules, hooks", what: "Allow or block each command and file access.", pillars: [7] },
  { stage: "It checks its work", who: "The agent", what: "Runs the check command and tests. When the change affects the running app, starts it with sample data and looks.", pillars: [2, 3, 6] },
  { stage: "It says it is done", who: "A Stop hook, if set up", what: "Runs the check command again. A failure sends the agent back to work.", pillars: [2, 3] },
  { stage: "A pull request opens", who: "Required CI", what: "CI reruns the checks. The pull request carries the proof: an end result, a reproducible run, and the key metrics the change can move.", pillars: [2, 3, 5] },
  { stage: "Independent agents review it", who: "Reviewer agents in a fresh context", what: "A reviewer that never saw the author's reasoning checks the diff against its spec, read-only, and runs each review angle the diff triggers. Its findings are verified before anyone fixes them.", pillars: [5] },
  { stage: "Merge", who: "Repository rules and a person", what: "The rules block the merge until checks pass and a person checks the proof and approves the latest changes, or has authorized the merge in advance within enforced limits.", pillars: [5, 7] },
];
const schedule = {
  label: "On a schedule",
  text: "Whoever maintains the guidance re-audits, and tests whether it still helps after a model release.",
  pillars: [8],
};
</script>

<template>
  <div class="path">
    <p class="path__band">
      <span class="path__label">{{ setup.label }}</span>
      <span>{{ setup.text }}</span>
      <PillarTags :pillars="setup.pillars" />
    </p>
    <div class="path__story">
      <!-- The stage names repeat in the steps, so assistive tech reads them once. -->
      <ol class="pin" aria-hidden="true">
        <li v-for="(step, index) in path" :key="step.stage" data-stage>
          <i>{{ index + 1 }}</i> <span>{{ step.stage }}</span>
        </li>
      </ol>
      <ol class="timeline steps" aria-label="The path of one change, from first step to merge">
        <li v-for="step in path" :key="step.stage" class="timeline__stage" data-step>
          <span class="timeline__when">
            <strong>{{ step.stage }}</strong>
            <span class="timeline__who">{{ step.who }}</span>
          </span>
          <span class="timeline__what">{{ step.what }}</span>
          <PillarTags :pillars="step.pillars" />
        </li>
      </ol>
    </div>
    <p class="path__band">
      <span class="path__label">{{ schedule.label }}</span>
      <span>{{ schedule.text }}</span>
      <PillarTags :pillars="schedule.pillars" />
    </p>
  </div>
</template>

<style scoped>
/* Figure 1: setup above, the numbered path of one change, maintenance below.
   The dashed bands mark what sits outside the path. */
.path { display: grid; gap: var(--space-3); font-size: var(--text-md); container-type: inline-size; overflow-wrap: anywhere; }
.path__band { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-1); max-width: none; margin: 0; padding: var(--space-3); border: 1px dashed var(--color-border); border-radius: var(--radius-panel); color: var(--color-muted); }
.path__label { color: var(--color-text); font-weight: var(--weight-semibold); }

/* Beside the text, the stage list pins at the middle of the screen. Its column
 * fits the longest stage name, so each name stays on one line, up to 15rem;
 * past that, as with a browser minimum font size, names wrap instead of
 * squeezing the text. */
.path__story { display: grid; grid-template-columns: fit-content(15rem) minmax(0, 1fr); gap: var(--space-8); }
.pin { position: sticky; top: calc(50svh - 8rem); align-self: start; display: grid; gap: var(--space-1); margin: 0; padding: 0; list-style: none; font-size: var(--text-sm); transition: opacity var(--duration-fast); }
.pin [data-stage] { position: relative; display: flex; gap: var(--space-2); align-items: baseline; overflow: hidden; padding: var(--space-2) var(--space-3); border-radius: var(--radius-inline); color: var(--color-muted); }
.pin [data-stage] > * { position: relative; }
.pin [data-stage]::before { content: ""; position: absolute; inset: 0; background: var(--color-accent); transform: scaleX(0); transform-origin: 0 50%; }
/* The fill slides only with motion on; otherwise the marked stage simply changes. */
.motion .pin [data-stage]::before { transition: transform 0.2s ease-out; }
.pin [data-stage][data-active] { color: var(--color-accent-text); }
.pin [data-stage][data-active]::before { transform: scaleX(1); }
.pin i { font-style: normal; font-variant-numeric: tabular-nums; font-weight: var(--weight-semibold); }
.pin[data-leaving] { opacity: 0; pointer-events: none; }

.timeline { display: grid; gap: 0; max-width: none; margin: 0; padding: 20svh 0; list-style: none; counter-reset: stage; }
.timeline__stage { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-2); align-content: center; min-height: 42svh; padding-left: var(--space-8); counter-increment: stage; }
.timeline__when { position: relative; display: grid; gap: 2px; font-size: var(--text-lg); }
.timeline__when::before { content: counter(stage); position: absolute; top: 0.15rem; left: calc(-1 * var(--space-8)); display: grid; place-items: center; width: 1.5rem; height: 1.5rem; border: 1px solid var(--color-border); border-radius: 50%; color: var(--color-muted); font-size: var(--text-xs); font-variant-numeric: tabular-nums; }
.timeline__who { color: var(--color-muted); font-size: var(--text-sm); }

/* In a narrow column the list pins as a strip of numbers above the text, and fades once the last step reaches it. */
@container (max-width: 38rem) {
  .path__story { grid-template-columns: minmax(0, 1fr); gap: 0; }
  .pin { top: 0; z-index: 5; display: flex; justify-content: space-between; padding-block: var(--space-2); background: var(--color-bg); }
  .pin { gap: var(--space-1); }
  .pin [data-stage] { flex: 1 1 0; justify-content: center; min-width: 0; padding-inline: 0; }
  /* Outranks the relative position above, so the hidden name leaves the flow and the number centers. */
  .pin [data-stage] > span { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .timeline { padding-bottom: 0; }
  .timeline__stage:last-child { min-height: auto; padding-block: var(--space-12) var(--space-8); }
}
</style>
