<script setup lang="ts">
// The opening idea: an agent stops when the work looks done, and the
// environment's gates carry it on to done. The agent (the accent dot) pauses at
// "Looks done", passes the three gates, and lands on "Is done". The base
// styles are the final state; the page's `motion` class plays the journey.
const { small = false } = defineProps<{ small?: boolean }>();
const gates = [
  { x: 162, label: "Tell" },
  { x: 220, label: "Check" },
  { x: 278, label: "Bound" },
];
</script>

<template>
  <svg
    class="cover-figure"
    :class="{ 'cover-figure--small': small }"
    viewBox="0 0 360 150"
    role="img"
    aria-label="An agent stops where the work looks done. Tell, check, and bound gates carry it on to where the work is done."
  >
    <path class="draw" d="M20 80 H330" pathLength="1" />
    <circle class="mark" cx="120" cy="80" r="7" />
    <text class="label label--muted" x="120" y="52" text-anchor="middle">Looks done</text>
    <g v-for="(gate, index) in gates" :key="gate.label" class="gate" :style="{ '--gate': index }">
      <rect :x="gate.x - 5" y="64" width="10" height="32" rx="3" />
      <text class="label label--muted" :x="gate.x" y="122" text-anchor="middle">{{ gate.label }}</text>
    </g>
    <circle class="mark" cx="318" cy="80" r="12" />
    <text class="label" x="318" y="52" text-anchor="middle">Is done</text>
    <g class="agent">
      <circle cx="0" cy="80" r="12" />
    </g>
    <path class="tick" d="M312 80 l4 4 l8 -9" pathLength="1" />
  </svg>
</template>

<style scoped>
.cover-figure { display: block; width: 100%; max-width: 34rem; height: auto; overflow: visible; }
.cover-figure--small { max-width: 20rem; }
.label { fill: var(--color-text); font-family: var(--font-ui); font-size: var(--figure-text, var(--text-xs)); font-weight: 600; }
.label--muted { fill: var(--color-muted); font-weight: 500; }
.draw { fill: none; stroke: var(--color-border); stroke-width: 2.5; stroke-linecap: round; }
.mark { fill: var(--color-bg); stroke: var(--color-border); stroke-width: 2.5; }
.gate rect { fill: var(--color-accent); }
.agent { fill: var(--color-accent); transform: translateX(318px); }
.tick { fill: none; stroke: var(--color-accent-text); stroke-width: 2.5; stroke-linecap: round; stroke-linejoin: round; }

/* Motion plays only once the section is in view, under the page's motion class. */
.motion .in .draw { stroke-dasharray: 1; stroke-dashoffset: 1; animation: cover-draw 1s 0.3s cubic-bezier(0.4, 0, 0.2, 1) forwards; }
.motion .in .agent { animation: cover-walk 3.2s 0.6s cubic-bezier(0.45, 0, 0.3, 1) both; }
.motion .in .gate rect { animation: cover-gate 0.3s both; animation-delay: calc(2.3s + var(--gate) * 0.42s); }
.motion .in .tick { stroke-dasharray: 1; stroke-dashoffset: 1; animation: cover-draw 0.4s 3.8s ease-out forwards; }
.motion .reveal:not(.in) :is(.agent, .tick) { opacity: 0; }
@keyframes cover-draw { to { stroke-dashoffset: 0; } }
@keyframes cover-walk {
  0% { transform: translateX(20px); }
  32%, 52% { transform: translateX(120px); }
  100% { transform: translateX(318px); }
}
@keyframes cover-gate { from { fill: var(--color-border); } }
</style>
