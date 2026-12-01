<script setup lang="ts">
// The scoring rule for a pillar that covers several artifacts: the pillar
// takes the level of its weakest one. The bar heights only rank the
// artifacts; they are not scores. Bars rise, then a line drops to the lowest
// and marks it as the pillar's score. The base styles are the final state.
const artifacts = [
  { label: "File", height: 108, weakest: false },
  { label: "Skill", height: 72, weakest: false },
  { label: "Review angle", height: 36, weakest: true },
];
const base = 150;
const lowest = base - Math.min(...artifacts.map((artifact) => artifact.height));
</script>

<template>
  <svg
    class="weakest-figure"
    viewBox="0 0 400 180"
    role="img"
    aria-label="A pillar that covers several files, skills, or review angles scores as its weakest one."
  >
    <path class="base" :d="`M0 ${base} H260`" />
    <g v-for="(artifact, index) in artifacts" :key="artifact.label" :style="{ '--i': index }">
      <rect
        class="bar"
        :class="{ 'bar--weakest': artifact.weakest }"
        :x="10 + index * 84"
        :y="base - artifact.height"
        width="44"
        :height="artifact.height"
        rx="4"
      />
      <text class="axis" :x="32 + index * 84" y="172" text-anchor="middle">{{ artifact.label }}</text>
    </g>
    <path class="floor" :d="`M0 ${lowest} H256`" />
    <text class="label" x="264" :y="lowest - 6">Pillar score</text>
    <text class="label label--muted" x="264" :y="lowest + 16">the weakest one</text>
  </svg>
</template>

<style scoped>
.weakest-figure { display: block; width: 100%; max-width: 34rem; height: auto; margin-top: var(--space-8); font-family: var(--font-ui); font-size: var(--figure-text, var(--text-xs)); }
.label { fill: var(--color-text); font-weight: var(--weight-semibold); }
.label--muted { fill: var(--color-muted); font-weight: var(--weight-medium); }
.axis { fill: var(--color-muted); }
.base { stroke: var(--color-border); stroke-width: 2; }
.bar { fill: var(--color-border); transform-box: fill-box; transform-origin: 50% 100%; }
.bar--weakest { fill: var(--color-accent); }
.floor { fill: none; stroke: var(--color-accent); stroke-width: 2; stroke-dasharray: 4 4; }

.motion .in .bar { animation: weakest-rise 0.6s cubic-bezier(0.2, 0.8, 0.2, 1) both; animation-delay: calc(0.2s + var(--i) * 0.2s); }
.motion .in .floor { animation: weakest-drop 0.6s 1.1s ease-out both; }
.motion .in .label { animation: weakest-fade 0.4s 1.6s ease-out both; }
@keyframes weakest-rise { from { transform: scaleY(0); } }
@keyframes weakest-drop { from { transform: translateY(-72px); opacity: 0; } }
@keyframes weakest-fade { from { opacity: 0; } }
</style>
