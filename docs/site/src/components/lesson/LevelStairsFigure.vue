<script setup lang="ts">
// Try it: the evidence for static gates climbs the score. Reading the script
// supports level 1 at most. Meeting all of pillar 2's audit check reaches
// level 2, and a check that also blocks merge and is tracked over time
// reaches level 3. The agent dot climbs the stairs; the base styles are the
// final state.
const steps = [
  { level: 1, lines: ["Read the", "script"] },
  { level: 2, lines: ["Audit check", "met in full"] },
  { level: 3, lines: ["Blocks merge,", "tracked"] },
];
const x = (index: number) => index * 135;
const y = (level: number) => 210 - level * 44;
</script>

<template>
  <svg
    class="stairs-figure"
    viewBox="0 0 400 214"
    role="img"
    aria-label="Reading the script supports level 1 at most. Level 2 needs all of pillar 2's audit check: one command runs every static gate, CI runs the same command, clean main is green, and suppressions are counted. Level 3 also needs that check to block merge and to be tracked over time."
  >
    <g v-for="(step, index) in steps" :key="step.level" class="step" :style="{ '--i': index }">
      <rect class="tread" :x="x(index)" :y="y(step.level)" width="130" :height="210 - y(step.level)" rx="4" />
      <text class="level" :x="x(index) + 12" :y="y(step.level) + 28">{{ step.level }}</text>
      <text class="label" :x="x(index) + 2">
        <tspan v-for="(line, row) in step.lines" :key="line" :x="x(index) + 2" :y="y(step.level) - 34 + row * 20">{{ line }}</tspan>
      </text>
    </g>
    <circle class="agent-dot" :cx="x(2) + 108" :cy="y(3) + 22" r="8" />
  </svg>
</template>

<style scoped>
.stairs-figure { display: block; width: 100%; max-width: 34rem; height: auto; margin-top: var(--space-8); font-family: var(--font-ui); font-size: var(--figure-text, var(--text-xs)); }
.tread { fill: var(--color-surface-raised); stroke: var(--color-border); stroke-width: 1.5; }
.step:last-of-type .tread { fill: var(--color-accent); stroke: var(--color-accent); }
.level { fill: var(--color-muted); font-size: 1.5em; font-weight: var(--weight-semibold); font-variant-numeric: tabular-nums; }
.step:last-of-type .level { fill: var(--color-accent-text); }
.label { fill: var(--color-text); font-weight: var(--weight-semibold); }
.agent-dot { fill: var(--color-bg); stroke: var(--color-text); stroke-width: 3; }

.motion .in .step { animation: stairs-rise 0.5s cubic-bezier(0.2, 0.8, 0.2, 1) both; animation-delay: calc(0.2s + var(--i) * 0.35s); }
.motion .in .agent-dot { animation: stairs-climb 1.6s 0.6s ease-in-out both; }
@keyframes stairs-rise { from { opacity: 0; transform: translateY(16px); } }
@keyframes stairs-climb {
  0% { transform: translate(-270px, 88px); }
  33% { transform: translate(-270px, 88px); }
  50% { transform: translate(-135px, 44px); }
  75% { transform: translate(-135px, 44px); }
  100% { transform: none; }
}
</style>
