<script setup lang="ts">
import { lessonPillars, principles } from "./pillars";

// How principles, pillars, and jobs fit together, drawn from the skill's own
// tables. Columns are the three jobs, and each column's head lists the pillars
// that do that job, so the head is the key. Rows are the principles; a row
// shows, under each job, the tiles of the pillars that principle relies on, so
// a principle with tiles in several columns spans jobs. The grid is drawn for
// the eye; a list under it says the same for screen readers. Motion lays the
// job columns, then fills each principle's row; the base styles are the final
// state.
const jobs = (["Tell", "Check", "Bound"] as const).map((job, index) => ({
  job,
  pillars: lessonPillars.filter((pillar) => pillar.job === job),
  style: { "--i": index },
}));
const rows = principles.map((principle, index) => {
  const uses = principle.pillars as readonly number[];
  const cells = jobs.map(({ job, pillars }) => ({
    job,
    numbers: pillars.map(({ number }) => number).filter((number) => uses.includes(number)),
  }));
  return {
    name: principle.name,
    style: { "--i": index },
    cells,
    spans: cells.filter(({ numbers }) => numbers.length).length > 1,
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
      <span class="fit__corner">Principle</span>
      <div v-for="group in jobs" :key="group.job" class="fit__head" :style="group.style">
        <span class="fit__job">{{ group.job }}</span>
        <span v-for="pillar in group.pillars" :key="pillar.number" class="fit__key"
          ><span class="fit__tile">{{ pillar.number }}</span><span>{{ pillar.title }}</span></span
        >
      </div>
      <template v-for="row in rows" :key="row.name">
        <span class="fit__name" :style="row.style"
          ><span class="fit__principle" :class="{ 'fit__principle--spans': row.spans }">{{ row.name }}</span></span
        >
        <span v-for="cell in row.cells" :key="cell.job" class="fit__cell" :style="row.style"
          ><span class="fit__cell-job">{{ cell.numbers.length ? cell.job : "" }}</span
          ><span v-for="number in cell.numbers" :key="number" class="fit__tile">{{ number }}</span></span
        >
      </template>
    </div>
    <ul class="visually-hidden">
      <li v-for="row in rows" :key="row.name">{{ row.sentence }}</li>
    </ul>
  </div>
</template>

<style scoped>
.fit { container-type: inline-size; font-size: var(--text-sm); }
.fit__grid { display: grid; grid-template-columns: minmax(min-content, 1.2fr) repeat(3, minmax(0, 1fr)); column-gap: var(--space-3); }
.fit__corner { align-self: end; padding-block-end: var(--space-2); color: var(--color-muted); font-size: var(--text-xs); }
/* A job is a column: a heavy rule, its name, and the pillars that do it. */
.fit__head { display: grid; grid-template-columns: minmax(0, 1fr); align-content: start; gap: var(--space-1); min-width: 0; padding-block: var(--space-2) var(--space-3); border-block-start: 2px solid var(--color-text); }
.fit__job { color: var(--color-text); font-size: var(--text-xs); font-weight: var(--weight-semibold); }
/* A name sits beside its tile and wraps between words. Only when its longest
 * word does not fit there does it move under the tile, so the name stays whole.
 * A zero basis makes the line break test use that longest word. The width cap
 * also caps that test, so a word wider than the whole column, which only a
 * browser minimum font size causes, breaks inside the column instead of
 * running into the next one. */
.fit__key { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 var(--space-2); min-width: 0; color: var(--color-muted); font-size: var(--text-xs); line-height: 1.3; }
.fit__key > :last-child { flex: 1 1 0; max-width: 100%; overflow-wrap: break-word; }
/* A pillar is a numbered square tile wherever it appears in the lesson. */
.fit__tile { display: inline-grid; flex: none; place-items: center; box-sizing: border-box; min-width: 1.5rem; min-height: 1.5rem; padding-inline: 0.2em; line-height: 1.1; border: 1px solid var(--color-border); border-radius: var(--radius-inline); background: var(--color-surface-raised); color: var(--color-text); font-size: var(--text-xs); font-variant-numeric: tabular-nums; font-weight: var(--weight-semibold); }
.fit__key .fit__tile { min-width: 1.25rem; min-height: 1.25rem; }
.fit__name, .fit__cell { display: flex; align-items: center; padding-block: var(--space-2); border-block-start: 1px solid var(--color-border-subtle); }
.fit__cell { flex-wrap: wrap; gap: var(--space-1); }
.fit__cell-job { display: none; }
/* A principle is a plain row label. A bar in the gutter beside it marks the
 * one that spans jobs, so no label is indented. */
.fit__principle { position: relative; color: var(--color-text); font-weight: var(--weight-medium); line-height: 1.3; }
.fit__principle--spans::before { content: ""; position: absolute; inset-block: 0.1em; inset-inline-start: calc(-1 * var(--space-2)); width: 3px; border-radius: 2px; background: var(--color-accent); }
/* Too narrow for a principle column beside three job columns: each principle
 * lists its pillars by job on the line under its name, and the heads follow as
 * the key. Job columns without the name column left tiles under unlabeled
 * columns, so the list takes over here. */
@container (width < 34rem) {
  .fit__grid { display: flex; flex-wrap: wrap; column-gap: var(--space-4); }
  .fit__corner { display: none; }
  .fit__head { flex: 1 0 100%; order: 1; }
  .fit__head:first-of-type { margin-block-start: var(--space-4); }
  .fit__name { flex: 1 0 100%; flex-wrap: wrap; padding-block-end: var(--space-1); }
  .fit__head + .fit__name { border-block-start: 0; padding-block-start: 0; }
  .fit__cell { border-block-start: 0; padding-block: 0 var(--space-2); }
  .fit__cell:not(:has(.fit__tile)) { display: none; }
  .fit__cell-job { display: inline; margin-inline-end: var(--space-1); color: var(--color-muted); font-size: var(--text-xs); font-weight: var(--weight-semibold); }
}
.visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }

.motion .in .fit__head { animation: fit-in 0.45s cubic-bezier(0.2, 0.8, 0.2, 1) both; animation-delay: calc(0.2s + var(--i) * 0.15s); }
.motion .in :is(.fit__name, .fit__cell) { animation: fit-row 0.4s ease-out both; animation-delay: calc(0.8s + var(--i) * 0.12s); }
@keyframes fit-in { from { opacity: 0; transform: translateY(-8px); } }
@keyframes fit-row { from { opacity: 0; } }
</style>
