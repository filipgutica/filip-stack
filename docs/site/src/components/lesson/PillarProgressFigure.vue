<script setup lang="ts">
// Where this pillar stands among the eight: earlier pillars stand built, this
// one rises in the accent with its job above it, and later ones wait as
// outlines. The base styles are the final state; motion raises the column.
const { number, job } = defineProps<{ number: number; job: "Tell" | "Check" | "Bound" }>();
const columns = Array.from({ length: 8 }, (_, index) => index + 1);
const x = (column: number) => 24 + (column - 1) * 40;
</script>

<template>
  <svg
    class="pillar-progress"
    viewBox="0 0 344 132"
    role="img"
    :aria-label="`Pillar ${number} of 8, a ${job} pillar.`"
  >
    <text class="job" :x="x(number) + 8" y="18" text-anchor="middle">{{ job }}</text>
    <rect
      v-for="column in columns"
      :key="column"
      class="column"
      :class="{ 'column--built': column < number, 'column--current': column === number }"
      :x="x(column)"
      y="30"
      width="16"
      height="72"
      rx="3"
    />
    <path class="plinth" d="M12 104 H332" />
    <text
      v-for="column in columns"
      :key="`n${column}`"
      class="number"
      :class="{ 'number--current': column === number }"
      :x="x(column) + 8"
      y="124"
      text-anchor="middle"
    >{{ column }}</text>
  </svg>
</template>

<style scoped>
.pillar-progress { display: block; width: 100%; max-width: 26rem; height: auto; margin-top: var(--space-6); font-family: var(--font-ui); font-size: var(--figure-text, var(--text-xs)); }
.column { fill: none; stroke: var(--color-border); stroke-width: 1.5; transform-box: fill-box; transform-origin: 50% 100%; }
.column--built { fill: var(--color-border); }
.column--current { fill: var(--color-accent); stroke: var(--color-accent); }
.plinth { stroke: var(--color-text); stroke-width: 2.5; stroke-linecap: round; }
.number { fill: var(--color-muted); font-variant-numeric: tabular-nums; }
.number--current { fill: var(--color-text); font-weight: var(--weight-semibold); }
.job { fill: var(--color-text); font-weight: var(--weight-semibold); }

.motion .in .column--current { animation: pillar-rise 0.7s 0.3s cubic-bezier(0.2, 0.8, 0.2, 1) both; }
.motion .in .job { animation: pillar-job 0.4s 0.9s ease-out both; }
@keyframes pillar-rise { from { transform: scaleY(0); } }
@keyframes pillar-job { from { opacity: 0; transform: translateY(6px); } }
</style>
