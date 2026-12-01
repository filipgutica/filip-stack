<script setup lang="ts">
// The two ways guidance goes stale. Drift: the vendor source changes, so the
// guidance's cited claim stops matching it. Decay: an instruction adds value
// while a model needs it; once a model follows it by default, it adds none or
// hurts, drawn as a dashed bar at or below zero. The base styles are the
// final, stale state; motion plays the change.
const zero = 160;
</script>

<template>
  <svg
    class="stale-figure"
    viewBox="0 0 400 226"
    role="img"
    aria-label="Drift: a vendor source changes, so a cited claim no longer matches. Decay: once a newer model follows an instruction by default, the instruction adds no value or hurts results."
  >
    <text class="label" x="0" y="14">Drift</text>
    <rect class="card" x="0" y="26" width="132" height="44" rx="6" />
    <text class="card-text" x="66" y="53" text-anchor="middle">Guidance</text>
    <path class="link" d="M138 48 H256" />
    <path class="break" d="M191 38 l12 20 M203 38 l-12 20" />
    <g class="source">
      <rect class="card card--changed" x="262" y="26" width="132" height="44" rx="6" />
      <text class="card-text" x="328" y="53" text-anchor="middle">Vendor source</text>
    </g>

    <text class="label" x="0" y="108">Decay</text>
    <text class="label label--muted" x="396" y="108" text-anchor="end">Value of an instruction</text>
    <rect class="value" x="44" :y="zero - 36" width="52" height="36" rx="4" />
    <rect class="value value--none" x="234" :y="zero" width="52" height="16" rx="4" />
    <text class="label label--muted" x="260" :y="zero - 10" text-anchor="middle">None, or hurts</text>
    <path class="axis" :d="`M0 ${zero} H400`" />
    <text class="axis-text" x="70" y="200" text-anchor="middle">Model needs it</text>
    <text class="axis-text" x="260" text-anchor="middle">
      <tspan x="260" y="200">Model follows it</tspan>
      <tspan x="260" y="220">by default</tspan>
    </text>
  </svg>
</template>

<style scoped>
.stale-figure { display: block; width: 100%; max-width: 34rem; height: auto; margin-top: var(--space-8); font-family: var(--font-ui); font-size: var(--figure-text, var(--text-xs)); }
.label { fill: var(--color-text); font-weight: var(--weight-semibold); }
.label--muted { fill: var(--color-muted); font-weight: var(--weight-medium); }
.card { fill: var(--color-surface-raised); stroke: var(--color-border); stroke-width: 1.5; }
.card--changed { stroke: var(--color-accent); stroke-width: 2.5; }
.card-text { fill: var(--color-text); font-weight: var(--weight-semibold); }
.link { fill: none; stroke: var(--color-border); stroke-width: 2; stroke-dasharray: 5 5; }
.break { stroke: var(--color-accent); stroke-width: 2.5; stroke-linecap: round; }
.source { transform-box: fill-box; transform-origin: center; transform: rotate(-4deg); }
.axis { stroke: var(--color-border); stroke-width: 2; }
.axis-text { fill: var(--color-muted); }
.value { fill: var(--color-accent); transform-box: fill-box; transform-origin: 50% 100%; }
.value--none { fill: none; stroke: var(--color-accent); stroke-width: 2; stroke-dasharray: 4 4; transform-origin: 50% 0; }

.motion .in .source { animation: stale-shift 0.6s 0.6s cubic-bezier(0.2, 0.8, 0.2, 1) both; }
.motion .in .break { animation: stale-pop 0.3s 1.2s ease-out both; }
.motion .in .value { animation: stale-grow 0.5s 1.5s ease-out both; }
.motion .in .value--none { animation-delay: 2s; }
@keyframes stale-shift { from { transform: none; } }
@keyframes stale-pop { from { opacity: 0; } }
@keyframes stale-grow { from { transform: scaleY(0); } }
</style>
