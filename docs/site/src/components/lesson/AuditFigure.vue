<script setup lang="ts">
// Run an audit: the eight pillar checks flow into three results, the scores,
// a statement of how much the agent can do alone, and an ordered fix list.
// The score bars show the worked example's result, every pillar at 1 of 3,
// and say so. The statement is drawn as lines of text, not a position on a
// scale. The base styles are the final state; motion runs the checks, then
// fills each result.
const checks = Array.from({ length: 8 }, (_, index) => index);
const statement = [104, 88, 60];
const fixes = [0, 1, 2];
</script>

<template>
  <svg
    class="audit-figure"
    viewBox="0 0 400 228"
    role="img"
    aria-label="An audit turns the eight pillar checks into scores, a statement of how much the agent can do alone, and an ordered fix list. The scores shown are the worked example's: every pillar at 1 of 3."
  >
    <text class="label label--muted" x="0" y="18">Eight pillar checks</text>
    <rect
      v-for="check in checks"
      :key="check"
      class="check"
      :style="{ '--i': check }"
      :x="check * 30"
      y="26"
      width="22"
      height="22"
      rx="5"
    />
    <path class="flow" d="M118 60 V84" />
    <path class="flow-head" d="M112 78 l6 7 l6 -7" />

    <g class="result" style="--r: 0">
      <text class="label" x="0" y="112">Scores</text>
      <rect v-for="check in checks" :key="`s${check}`" class="bar-track" :x="check * 14" y="124" width="9" height="60" rx="2" />
      <rect v-for="check in checks" :key="`b${check}`" class="bar" :x="check * 14" y="164" width="9" height="20" rx="2" />
      <text class="label label--muted" x="0">
        <tspan x="0" y="204">Worked example:</tspan>
        <tspan x="0" y="224">1 of 3 each</tspan>
      </text>
    </g>
    <g class="result" style="--r: 1">
      <text class="label" x="140" y="112">Agent alone</text>
      <rect v-for="(width, line) in statement" :key="line" class="line" x="140" :y="128 + line * 18" :width="width" height="8" rx="4" />
    </g>
    <g class="result" style="--r: 2">
      <text class="label" x="280" y="112">Ordered fixes</text>
      <g v-for="fix in fixes" :key="fix">
        <text class="fix-number" x="280" :y="140 + fix * 22">{{ fix + 1 }}</text>
        <rect class="fix" x="298" :y="130 + fix * 22" :width="94 - fix * 18" height="12" rx="6" />
      </g>
    </g>
  </svg>
</template>

<style scoped>
.audit-figure { display: block; width: 100%; max-width: 34rem; height: auto; margin-top: var(--space-8); font-family: var(--font-ui); font-size: var(--figure-text, var(--text-xs)); }
.label { fill: var(--color-text); font-weight: var(--weight-semibold); }
.label--muted { fill: var(--color-muted); font-weight: var(--weight-medium); }
.check { fill: var(--color-surface-raised); stroke: var(--color-border); stroke-width: 1.5; }
.flow { stroke: var(--color-border); stroke-width: 2.5; stroke-linecap: round; }
.flow-head { fill: none; stroke: var(--color-border); stroke-width: 2.5; stroke-linecap: round; stroke-linejoin: round; }
.bar-track { fill: var(--color-border-subtle); }
.bar { fill: var(--color-accent); transform-box: fill-box; transform-origin: 50% 100%; }
.line { fill: var(--color-border); transform-box: fill-box; transform-origin: 0 50%; }
.fix-number { fill: var(--color-muted); font-variant-numeric: tabular-nums; }
.fix { fill: var(--color-text); transform-box: fill-box; transform-origin: 0 50%; }

.motion .in .check { animation: audit-check 0.5s ease-out both; animation-delay: calc(0.2s + var(--i) * 0.12s); }
.motion .in .result { animation: audit-result 0.5s ease-out both; animation-delay: calc(1.4s + var(--r) * 0.4s); }
.motion .in .bar { animation: audit-grow 0.6s ease-out both; animation-delay: 1.6s; }
.motion .in .line { animation: audit-grow-x 0.5s ease-out both; animation-delay: 2s; }
.motion .in .fix { animation: audit-grow-x 0.5s ease-out both; animation-delay: 2.4s; }
@keyframes audit-check { 50% { fill: var(--color-accent); stroke: var(--color-accent); } }
@keyframes audit-result { from { opacity: 0; transform: translateY(8px); } }
@keyframes audit-grow { from { transform: scaleY(0); } }
@keyframes audit-grow-x { from { transform: scaleX(0); } }
</style>
