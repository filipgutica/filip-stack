<script setup lang="ts">
// Run an audit: the eight pillar checks flow into three results, the scores,
// how far the agent can go alone, and an ordered fix list. The score bars use
// the worked example's real result, every pillar at 1 of 3. The base styles
// are the final state; motion runs the checks, then fills each result.
const checks = Array.from({ length: 8 }, (_, index) => index);
const stages = [0, 1, 2, 3, 4, 5, 6];
const fixes = [0, 1, 2];
</script>

<template>
  <svg
    class="audit-figure"
    viewBox="0 0 400 200"
    role="img"
    aria-label="An audit turns the eight pillar checks into scores, how far the agent can go alone, and an ordered fix list."
  >
    <text class="label label--muted" x="0" y="14">Eight pillar checks</text>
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
    </g>
    <g class="result" style="--r: 1">
      <text class="label" x="140" y="112">Agent alone</text>
      <path class="stage-line" d="M140 154 H250" />
      <circle v-for="stage in stages" :key="stage" class="stage" :cx="140 + stage * 18" cy="154" r="4" />
      <circle class="marker" cx="194" cy="154" r="8" />
    </g>
    <g class="result" style="--r: 2">
      <text class="label" x="280" y="112">Ordered fixes</text>
      <g v-for="fix in fixes" :key="fix">
        <text class="fix-number" x="280" :y="140 + fix * 22">{{ fix + 1 }}</text>
        <rect class="fix" x="296" :y="130 + fix * 22" :width="96 - fix * 18" height="12" rx="6" />
      </g>
    </g>
  </svg>
</template>

<style scoped>
.audit-figure { display: block; width: 100%; max-width: 34rem; height: auto; margin-top: var(--space-8); }
.label { fill: var(--color-text); font-family: var(--font-ui); font-size: 13px; font-weight: 600; }
.label--muted { fill: var(--color-muted); font-weight: 500; }
.check { fill: var(--color-surface-raised); stroke: var(--color-border); stroke-width: 1.5; }
.flow { stroke: var(--color-border); stroke-width: 2.5; stroke-linecap: round; }
.flow-head { fill: none; stroke: var(--color-border); stroke-width: 2.5; stroke-linecap: round; stroke-linejoin: round; }
.bar-track { fill: var(--color-border-subtle); }
.bar { fill: var(--color-accent); transform-box: fill-box; transform-origin: 50% 100%; }
.stage-line { stroke: var(--color-border); stroke-width: 2; }
.stage { fill: var(--color-bg); stroke: var(--color-border); stroke-width: 1.5; }
.marker { fill: var(--color-accent); }
.fix-number { fill: var(--color-muted); font-family: var(--font-ui); font-size: 12px; font-variant-numeric: tabular-nums; }
.fix { fill: var(--color-text); transform-box: fill-box; transform-origin: 0 50%; }

.motion .in .check { animation: audit-check 0.5s ease-out both; animation-delay: calc(0.2s + var(--i) * 0.12s); }
.motion .in .result { animation: audit-result 0.5s ease-out both; animation-delay: calc(1.4s + var(--r) * 0.4s); }
.motion .in .bar { animation: audit-grow 0.6s ease-out both; animation-delay: 1.6s; }
.motion .in .marker { animation: audit-slide 0.9s cubic-bezier(0.4, 0, 0.2, 1) both; animation-delay: 2s; }
.motion .in .fix { animation: audit-grow-x 0.5s ease-out both; animation-delay: 2.4s; }
@keyframes audit-check { 50% { fill: var(--color-accent); stroke: var(--color-accent); } }
@keyframes audit-result { from { opacity: 0; transform: translateY(8px); } }
@keyframes audit-grow { from { transform: scaleY(0); } }
@keyframes audit-grow-x { from { transform: scaleX(0); } }
@keyframes audit-slide { from { transform: translateX(-54px); } }
</style>
