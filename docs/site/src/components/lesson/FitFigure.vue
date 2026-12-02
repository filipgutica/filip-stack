<script setup lang="ts">
import { lessonPillars, principles } from "./pillars";

// How principles, pillars, and jobs fit together, drawn from the skill's own
// tables. Columns are the pillars, grouped under the one job each does, so the
// jobs split the pillars. Rows are the principles, and a dot marks each pillar
// that serves one, so a principle spans pillars across jobs. The grid is
// drawn for the eye; a list under it says the same for screen readers. On a
// narrow figure each principle's name moves above its row of dots. Motion lays
// the job bands, drops the pillars into them, then fills each principle's
// row; the base styles are the final state.
const jobs = (["Tell", "Check", "Bound"] as const).map((job, index) => {
  const pillars = lessonPillars.filter((pillar) => pillar.job === job);
  return { job, pillars, style: { gridColumn: `span ${pillars.length}`, "--i": index } };
});
const columns = jobs.flatMap(({ pillars }) => pillars);
// The first pillar of each job after the first draws the dashed job divider.
const jobStarts = new Set<number>(jobs.slice(1).map(({ pillars }) => pillars[0]!.number));
const startsJob = (number: number) => ({ "fit__job-start": jobStarts.has(number) });
const heads = columns.map(({ number }, index) => ({ number, class: startsJob(number), style: { "--i": index } }));
const rows = principles.map((principle, index) => {
  const uses = principle.pillars as readonly number[];
  return {
    name: principle.name,
    style: { "--i": index },
    cells: columns.map(({ number }) => ({ number, serves: uses.includes(number), class: startsJob(number) })),
    // The same row as a list, for a figure too narrow for eight columns: each
    // job that serves it, followed by its pillar tiles.
    // A job's label rides with its first tile, so a wrap never strands it.
    uses: jobs.flatMap(({ job, pillars }) =>
      pillars
        .filter(({ number }) => uses.includes(number))
        .map(({ number }, index) => ({ number, job: index ? "" : job })),
    ),
    // Said in full for screen readers, which skip the drawn grid.
    sentence: `${principle.name} relies on ${uses
      .map((number) => {
        const { title, job } = lessonPillars[number - 1]!;
        return `pillar ${number}, ${title} (${job})`;
      })
      .join(", ")}.`,
  };
});
</script>

<template>
  <div class="fit">
    <div class="fit__grid" aria-hidden="true">
      <span class="fit__corner" />
      <span v-for="group in jobs" :key="group.job" class="fit__job" :style="group.style">{{ group.job }}</span>
      <span class="fit__corner fit__corner--label">Principle</span>
      <span v-for="head in heads" :key="head.number" class="fit__head" :class="head.class" :style="head.style"
        ><span class="fit__tile">{{ head.number }}</span></span
      >
      <template v-for="row in rows" :key="row.name">
        <span class="fit__name" :style="row.style"
          ><span class="fit__principle">{{ row.name }}</span>
          <span class="fit__uses"
            ><span v-for="item in row.uses" :key="item.number" class="fit__use"
              ><span class="fit__use-job">{{ item.job }}</span><span class="fit__tile">{{ item.number }}</span></span
            ></span
          ></span
        >
        <span v-for="cell in row.cells" :key="cell.number" class="fit__cell" :class="cell.class" :style="row.style"
          ><span v-if="cell.serves" class="fit__dot"
        /></span>
      </template>
    </div>
    <ul class="visually-hidden">
      <li v-for="row in rows" :key="row.name">{{ row.sentence }}</li>
    </ul>
    <dl class="fit__legend">
      <div v-for="group in jobs" :key="group.job">
        <dt>{{ group.job }}</dt>
        <dd>
          <span v-for="pillar in group.pillars" :key="pillar.number" class="fit__legend-item">
            <span class="fit__tile fit__tile--small" aria-hidden="true">{{ pillar.number }}</span>
            <span class="visually-hidden">Pillar {{ pillar.number }}:</span>
            {{ pillar.title }}
          </span>
        </dd>
      </div>
    </dl>
  </div>
</template>

<style scoped>
.fit { display: grid; gap: var(--space-6); max-width: 34rem; container-type: inline-size; font-size: var(--text-sm); }
/* The tile and its type shrink with a narrow figure, so eight columns fit at any text size. */
.fit__grid { --tile: min(1.75rem, 10cqi); --tile-text: min(var(--text-xs), 4.6cqi); display: grid; grid-template-columns: minmax(0, 2.4fr) var(--pillar-columns); align-items: center; }
/* Pillar columns grow to fit their tile and the job label over them, so Bound's
 * one-column label is never cut off at large text sizes. */
.fit__grid { --pillar-columns: repeat(8, minmax(max-content, 1fr)); }
.fit__corner--label { align-self: end; padding-block-end: var(--space-2); color: var(--color-muted); font-size: var(--text-xs); }
/* A job is a band over the pillars that do it: one bracket, one job. */
.fit__job { margin-inline: 3px; margin-block-end: var(--space-2); padding-block-end: var(--space-1); border-block-end: 2px solid var(--color-text); color: var(--color-text); font-size: var(--tile-text); font-weight: var(--weight-semibold); text-align: center; white-space: nowrap; }
.fit__head { display: grid; justify-items: center; padding-block-end: var(--space-2); }
/* A pillar is a numbered square tile wherever it appears in the lesson. */
/* Minimum sizes, so a tile grows when a browser minimum font enlarges its number. */
.fit__tile { display: inline-grid; place-items: center; box-sizing: border-box; min-width: var(--tile); min-height: var(--tile); padding-inline: 0.2em; line-height: 1.1; border: 1.5px solid var(--color-border); border-radius: var(--radius-inline); background: var(--color-surface-raised); color: var(--color-text); font-size: var(--tile-text); font-variant-numeric: tabular-nums; font-weight: var(--weight-semibold); }
.fit__tile--small { --tile: 1.25rem; --tile-text: var(--text-xs); margin-inline-end: var(--space-2); }
.fit__name, .fit__cell { align-self: stretch; display: grid; align-items: center; border-block-start: 1px solid var(--color-border-subtle); }
.fit__name { padding-block: var(--space-2); padding-inline-end: var(--space-2); }
.fit__cell { justify-items: center; }
/* A principle is a pill wherever it appears in the lesson. */
.fit__principle { justify-self: start; padding: 2px var(--space-3); border: 1.5px solid var(--color-border-subtle); border-radius: var(--radius-pill); color: var(--color-text); font-weight: var(--weight-medium); line-height: 1.3; overflow-wrap: anywhere; }
.fit__job-start { border-inline-start: 1px dashed var(--color-border); }
.fit__dot { width: min(0.75rem, 4.5cqi); height: min(0.75rem, 4.5cqi); border-radius: 50%; background: var(--color-accent); }
@container (max-width: 26rem) {
  .fit__grid { grid-template-columns: var(--pillar-columns); }
  .fit__corner { display: none; }
  /* Containment keeps a full-row name from widening the pillar columns. */
  .fit__name { grid-column: 1 / -1; padding-block-end: var(--space-1); contain: inline-size; }
  .fit__cell { border-block-start: 0; padding-block-end: var(--space-2); }
  .fit__principle { padding-inline: var(--space-2); }
}
.fit__uses { display: none; }
/* Too narrow for eight columns at the reader's text size: each principle lists
 * its pillars by job instead, and the list wraps. em follows the figure's text;
 * 20.5em leaves room for a browser minimum font size that enlarges the labels. */
@container (max-width: 20.5em) {
  .fit__grid { grid-template-columns: minmax(0, 1fr); }
  :is(.fit__job, .fit__head, .fit__cell) { display: none; }
  .fit__name { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
  .fit__uses { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-1); color: var(--color-muted); font-size: var(--text-xs); font-weight: var(--weight-semibold); }
  .fit__use { display: inline-flex; align-items: center; gap: var(--space-1); white-space: nowrap; }
  .fit__use-job:empty { display: none; }
  .fit__use-job:not(:empty) { margin-inline-start: var(--space-2); }
  .fit__uses .fit__tile { --tile: 1.6em; --tile-text: var(--text-xs); }
}
.fit__legend { display: grid; gap: var(--space-3); margin: 0; }
.fit__legend > div { display: grid; grid-template-columns: minmax(4rem, max-content) minmax(0, 1fr); gap: var(--space-3); }
.fit__legend dt { color: var(--color-text); font-size: var(--text-xs); font-weight: var(--weight-semibold); }
.fit__legend dd { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-4); min-width: 0; margin: 0; color: var(--color-muted); }
.fit__legend-item { display: inline-flex; align-items: center; min-width: 0; overflow-wrap: anywhere; }
@container (max-width: 20rem) {
  .fit__legend > div { grid-template-columns: minmax(0, 1fr); gap: var(--space-1); }
}
.visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }

.motion .in .fit__job { animation: fit-band 0.5s cubic-bezier(0.2, 0.8, 0.2, 1) both; animation-delay: calc(0.2s + var(--i) * 0.15s); }
.motion .in .fit__head { animation: fit-drop 0.4s cubic-bezier(0.2, 0.8, 0.2, 1) both; animation-delay: calc(0.6s + var(--i) * 0.08s); }
.motion .in :is(.fit__name, .fit__cell) { animation: fit-row 0.4s ease-out both; animation-delay: calc(1.4s + var(--i) * 0.15s); }
@keyframes fit-band { from { opacity: 0; clip-path: inset(0 100% 0 0); } }
@keyframes fit-drop { from { opacity: 0; transform: translateY(-10px); } }
@keyframes fit-row { from { opacity: 0; } }
</style>
