<script setup lang="ts">
// The decay test: take one section out of the guidance, run matched tasks with
// and without it, and delete it only when the results show no difference. The
// section lifts out, the two runs fill to the same length, and the section is
// marked for deletion. The base styles are the final state.
const sections = [0, 1, 2, 3];
const tested = 2;
</script>

<template>
  <svg
    class="decay-test-figure"
    viewBox="0 0 400 170"
    role="img"
    aria-label="The decay test: remove one section, compare matched runs with and without it, and delete it only when they show no difference."
  >
    <rect class="doc" x="0" y="0" width="128" height="150" rx="8" />
    <rect
      v-for="section in sections"
      :key="section"
      class="section"
      :class="{ 'section--tested': section === tested }"
      x="14"
      :y="16 + section * 32"
      width="100"
      height="20"
      rx="4"
    />
    <text class="label" x="170" y="40">With it</text>
    <rect class="track" x="270" y="28" width="130" height="16" rx="8" />
    <rect class="run" x="270" y="28" width="102" height="16" rx="8" />
    <text class="label" x="170" y="82">Without it</text>
    <rect class="track" x="270" y="70" width="130" height="16" rx="8" />
    <rect class="run" x="270" y="70" width="102" height="16" rx="8" />
    <text class="label label--accent" x="170" y="124">No difference: delete it</text>
  </svg>
</template>

<style scoped>
.decay-test-figure { display: block; width: 100%; max-width: 34rem; height: auto; margin-top: var(--space-8); font-family: var(--font-ui); font-size: var(--figure-text, var(--text-xs)); }
.label { fill: var(--color-text); font-weight: var(--weight-semibold); }
.label--accent { fill: var(--color-text); }
.doc { fill: var(--color-surface-raised); stroke: var(--color-border); stroke-width: 1.5; }
.section { fill: var(--color-border); }
.section--tested { fill: none; stroke: var(--color-accent); stroke-width: 2; stroke-dasharray: 4 4; }
.track { fill: var(--color-border-subtle); }
.run { fill: var(--color-accent); transform-box: fill-box; transform-origin: 0 50%; }

.motion .in .section--tested { animation: decay-lift 1s 0.3s ease-in-out both; }
.motion .in .run { animation: decay-run 0.9s 1.2s cubic-bezier(0.4, 0, 0.2, 1) both; }
.motion .in .label--accent { animation: decay-fade 0.4s 2.2s ease-out both; }
@keyframes decay-lift {
  0% { fill: var(--color-border); stroke-dasharray: none; transform: none; }
  50% { fill: var(--color-accent); transform: translateX(24px); }
  100% { transform: none; }
}
@keyframes decay-run { from { transform: scaleX(0); } }
@keyframes decay-fade { from { opacity: 0; } }
</style>
