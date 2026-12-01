<script setup lang="ts">
// New project: the first three gates go in before the code. Each later gate
// then shrinks what a person reviews. Motion adds the gates one by one while
// the review bar shrinks; the base styles are the final state.
const first = [
  { x: 0, width: 112, label: "Starts the app" },
  { x: 124, width: 132, label: "Runs every check" },
  { x: 268, width: 132, label: "Stays in bounds" },
];
const later = [0, 1, 2, 3];
</script>

<template>
  <svg
    class="new-project-figure"
    viewBox="0 0 400 180"
    role="img"
    aria-label="First, gates that let the agent start the app, run every check, and stay out of what it must never touch. Each later gate shrinks what a person reviews."
  >
    <g v-for="(gate, index) in first" :key="gate.label" class="first" :style="{ '--gate': index }">
      <rect :x="gate.x" y="4" :width="gate.width" height="30" rx="6" />
      <text :x="gate.x + gate.width / 2" y="24" text-anchor="middle">{{ gate.label }}</text>
    </g>
    <text class="label label--muted" x="0" y="74">Later gates</text>
    <rect
      v-for="gate in later"
      :key="gate"
      class="later"
      :style="{ '--gate': gate }"
      :x="92 + gate * 26"
      y="61"
      width="16"
      height="16"
      rx="3"
    />
    <text class="label" x="0" y="124">What a person reviews</text>
    <rect class="track" x="0" y="136" width="400" height="14" rx="7" />
    <rect class="review" x="0" y="136" width="120" height="14" rx="7" />
  </svg>
</template>

<style scoped>
.new-project-figure { display: block; width: 100%; max-width: 34rem; height: auto; margin-top: var(--space-8); }
.label { fill: var(--color-text); font-family: var(--font-ui); font-size: 13px; font-weight: 600; }
.label--muted { fill: var(--color-muted); font-weight: 500; }
.first { transform-box: fill-box; transform-origin: center; }
.first rect { fill: var(--color-accent); }
.first text { fill: var(--color-accent-text); font-family: var(--font-ui); font-size: 12px; font-weight: 600; }
.later { fill: none; stroke: var(--color-accent); stroke-width: 2; transform-box: fill-box; transform-origin: center; }
.track { fill: var(--color-border-subtle); }
.review { fill: var(--color-text); transform-box: fill-box; transform-origin: 0 50%; }

.motion .in .first { animation: np-pop 0.4s cubic-bezier(0.2, 0.8, 0.2, 1) both; animation-delay: calc(0.2s + var(--gate) * 0.25s); }
.motion .in .later { animation: np-pop 0.35s cubic-bezier(0.2, 0.8, 0.2, 1) both; animation-delay: calc(1.3s + var(--gate) * 0.35s); }
.motion .in .review { animation: np-shrink 1.4s 1.3s steps(4, end) both; }
@keyframes np-pop { from { opacity: 0; transform: scale(0.6); } }
@keyframes np-shrink { from { transform: scaleX(3.333); } }
</style>
