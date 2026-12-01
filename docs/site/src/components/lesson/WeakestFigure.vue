<script setup lang="ts">
// The scoring rule for a pillar that covers several artifacts: the pillar
// takes the level of its weakest one. Bars rise to their levels, then a line
// drops to the lowest and marks it as the pillar's score. The base styles
// are the final state.
const artifacts = [
  { label: "File", level: 3 },
  { label: "Skill", level: 2 },
  { label: "Review angle", level: 1 },
];
const levelY = (level: number) => 150 - level * 36;
</script>

<template>
  <svg
    class="weakest-figure"
    viewBox="0 0 400 180"
    role="img"
    aria-label="A pillar that covers several files, skills, or review angles scores as its weakest one."
  >
    <text v-for="level in [1, 2, 3]" :key="level" class="axis" x="0" :y="levelY(level) + 4">{{ level }}</text>
    <path class="base" d="M20 150 H280" />
    <g v-for="(artifact, index) in artifacts" :key="artifact.label" :style="{ '--i': index }">
      <rect
        class="bar"
        :class="{ 'bar--weakest': artifact.level === 1 }"
        :x="40 + index * 84"
        :y="levelY(artifact.level)"
        width="44"
        :height="150 - levelY(artifact.level)"
        rx="4"
      />
      <text class="axis" :x="62 + index * 84" y="170" text-anchor="middle">{{ artifact.label }}</text>
    </g>
    <path class="floor" :d="`M20 ${levelY(1)} H290`" pathLength="1" />
    <text class="label" x="298" :y="levelY(1) - 6">Pillar score</text>
    <text class="label label--muted" x="298" :y="levelY(1) + 12">the weakest, 1</text>
  </svg>
</template>

<style scoped>
.weakest-figure { display: block; width: 100%; max-width: 34rem; height: auto; margin-top: var(--space-8); }
.label { fill: var(--color-text); font-family: var(--font-ui); font-size: 13px; font-weight: 600; }
.label--muted { fill: var(--color-muted); font-weight: 500; }
.axis { fill: var(--color-muted); font-family: var(--font-ui); font-size: 12px; font-variant-numeric: tabular-nums; }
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
