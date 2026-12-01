<script setup lang="ts">
// New project: the first three gates go in before the code. Each later gate
// then lowers what a person reviews: a falling step line that carries on past
// the last drawn gate, with no count or end point. Motion adds the gates one
// by one and draws the line; the base styles are the final state.
const first = [
  { lines: ["Starts", "the app"] },
  { lines: ["Runs every", "check"] },
  { lines: ["Stays in", "bounds"] },
].map((gate, index) => ({ ...gate, x: index * 136 }));
const later = [0, 1, 2].map((gate) => 120 + gate * 30);
const step = 10;
const review = `M0 146 ${later.map((x, index) => `H${x + 8} V${146 + (index + 1) * step}`).join(" ")} H212`;
const beyond = `M212 ${146 + later.length * step} H236 V${146 + (later.length + 1) * step} H260`;
</script>

<template>
  <svg
    class="new-project-figure"
    viewBox="0 0 400 200"
    role="img"
    aria-label="First, gates that let the agent start the app, run every check, and stay out of what it must never touch. Each later gate lowers what a person reviews."
  >
    <g v-for="(gate, index) in first" :key="gate.x" class="first" :style="{ '--gate': index }">
      <rect :x="gate.x" y="4" width="128" height="50" rx="6" />
      <text>
        <tspan v-for="(line, row) in gate.lines" :key="line" :x="gate.x + 64" :y="25 + row * 18" text-anchor="middle">{{ line }}</tspan>
      </text>
    </g>
    <text class="label label--muted" x="0" y="92">Later gates</text>
    <rect v-for="(x, gate) in later" :key="x" class="later" :style="{ '--gate': gate }" :x="x" y="79" width="16" height="16" rx="3" />
    <circle v-for="dot in [0, 1, 2]" :key="`d${dot}`" class="more" :cx="214 + dot * 9" cy="87" r="2" />
    <text class="label" x="0" y="130">What a person reviews</text>
    <path class="review" :d="review" pathLength="1" />
    <path class="review review--beyond" :d="beyond" />
  </svg>
</template>

<style scoped>
.new-project-figure { display: block; width: 100%; max-width: 34rem; height: auto; margin-top: var(--space-8); font-family: var(--font-ui); font-size: var(--figure-text, var(--text-xs)); }
.label { fill: var(--color-text); font-weight: var(--weight-semibold); }
.label--muted { fill: var(--color-muted); font-weight: var(--weight-medium); }
.first { transform-box: fill-box; transform-origin: center; }
.first rect { fill: var(--color-accent); }
.first text { fill: var(--color-accent-text); font-weight: var(--weight-semibold); }
.later { fill: none; stroke: var(--color-accent); stroke-width: 2; transform-box: fill-box; transform-origin: center; }
.more { fill: var(--color-accent); }
.review { fill: none; stroke: var(--color-text); stroke-width: 3; stroke-linecap: round; stroke-linejoin: round; }
.review--beyond { stroke: var(--color-muted); stroke-width: 2; stroke-dasharray: 4 5; }

.motion .in .first { animation: np-pop 0.4s cubic-bezier(0.2, 0.8, 0.2, 1) both; animation-delay: calc(0.2s + var(--gate) * 0.25s); }
.motion .in .later { animation: np-pop 0.35s cubic-bezier(0.2, 0.8, 0.2, 1) both; animation-delay: calc(1.3s + var(--gate) * 0.35s); }
.motion .in .review:not(.review--beyond) { stroke-dasharray: 1; animation: np-draw 1.4s 1.3s ease-in-out both; }
.motion .in .review--beyond, .motion .in .more { animation: np-fade 0.4s 2.6s ease-out both; }
@keyframes np-pop { from { opacity: 0; transform: scale(0.6); } }
@keyframes np-draw { from { stroke-dashoffset: 1; } to { stroke-dashoffset: 0; } }
@keyframes np-fade { from { opacity: 0; } }
</style>
