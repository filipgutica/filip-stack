<script setup lang="ts">
// Try it: the evidence for static gates climbs the score. Reading the script
// supports level 1 at most, a run on clean main reaches level 2, and a check
// that blocks merge and is tracked over time reaches level 3. The agent dot
// climbs the stairs; the base styles are the final state.
const steps = [
  { level: 1, label: "Read the script" },
  { level: 2, label: "Run on clean main" },
  { level: 3, label: "Required to merge, tracked" },
];
const x = (index: number) => 20 + index * 120;
const y = (level: number) => 170 - level * 44;
</script>

<template>
  <svg
    class="stairs-figure"
    viewBox="0 0 400 190"
    role="img"
    aria-label="Reading the script supports level 1 at most. A run on clean main reaches level 2. A check that blocks merge and is tracked over time reaches level 3."
  >
    <g v-for="(step, index) in steps" :key="step.level" class="step" :style="{ '--i': index }">
      <rect class="tread" :x="x(index)" :y="y(step.level)" width="116" :height="170 - y(step.level)" rx="4" />
      <text class="level" :x="x(index) + 12" :y="y(step.level) + 26">{{ step.level }}</text>
      <text
        class="label"
        :x="index === steps.length - 1 ? x(index) + 116 : x(index) + 4"
        :y="y(step.level) - 12"
        :text-anchor="index === steps.length - 1 ? 'end' : 'start'"
      >{{ step.label }}</text>
    </g>
    <circle class="agent-dot" :cx="x(2) + 96" :cy="y(3) + 22" r="8" />
  </svg>
</template>

<style scoped>
.stairs-figure { display: block; width: 100%; max-width: 34rem; height: auto; margin-top: var(--space-8); }
.tread { fill: var(--color-surface-raised); stroke: var(--color-border); stroke-width: 1.5; }
.step:last-of-type .tread { fill: var(--color-accent); stroke: var(--color-accent); }
.level { fill: var(--color-muted); font-family: var(--font-ui); font-size: 18px; font-weight: 700; font-variant-numeric: tabular-nums; }
.step:last-of-type .level { fill: var(--color-accent-text); }
.label { fill: var(--color-text); font-family: var(--font-ui); font-size: 12px; font-weight: 600; }
.agent-dot { fill: var(--color-bg); stroke: var(--color-text); stroke-width: 3; }

.motion .in .step { animation: stairs-rise 0.5s cubic-bezier(0.2, 0.8, 0.2, 1) both; animation-delay: calc(0.2s + var(--i) * 0.35s); }
.motion .in .agent-dot { animation: stairs-climb 1.6s 0.6s ease-in-out both; }
@keyframes stairs-rise { from { opacity: 0; transform: translateY(16px); } }
@keyframes stairs-climb {
  0% { transform: translate(-240px, 88px); }
  33% { transform: translate(-240px, 88px); }
  50% { transform: translate(-120px, 44px); }
  75% { transform: translate(-120px, 44px); }
  100% { transform: none; }
}
</style>
