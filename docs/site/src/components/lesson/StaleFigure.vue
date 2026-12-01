<script setup lang="ts">
// The two ways guidance goes stale. Drift: the vendor source changes, so the
// guidance's cited claim stops matching it. Decay: as newer models arrive, an
// instruction they already follow adds less. The base styles are the final,
// stale state; motion plays the change.
const models = ["Older model", "Newer", "Newest"].map((name, index) => ({ name, index }));
</script>

<template>
  <svg
    class="stale-figure"
    viewBox="0 0 400 190"
    role="img"
    aria-label="Drift: a vendor source changes, so a cited claim no longer matches. Decay: each newer model follows an instruction by default, so it adds less value."
  >
    <text class="label" x="0" y="14">Drift</text>
    <rect class="card" x="0" y="26" width="120" height="44" rx="6" />
    <text class="card-text" x="60" y="53" text-anchor="middle">Guidance</text>
    <path class="link" d="M126 48 H262" pathLength="1" />
    <path class="break" d="M188 38 l12 20 M200 38 l-12 20" />
    <g class="source">
      <rect class="card card--changed" x="268" y="26" width="120" height="44" rx="6" />
      <text class="card-text card-text--changed" x="328" y="53" text-anchor="middle">Vendor source</text>
    </g>

    <text class="label" x="0" y="112">Decay</text>
    <path class="axis" d="M0 176 H388" />
    <g v-for="model in models" :key="model.name" :style="{ '--m': model.index }">
      <rect class="value" :x="40 + model.index * 120" :y="128 + model.index * 16" width="56" :height="48 - model.index * 16" rx="4" />
      <text class="axis-text" :x="68 + model.index * 120" y="188" text-anchor="middle">{{ model.name }}</text>
    </g>
    <text class="label label--muted" x="388" y="112" text-anchor="end">Value of an instruction</text>
  </svg>
</template>

<style scoped>
.stale-figure { display: block; width: 100%; max-width: 34rem; height: auto; margin-top: var(--space-8); }
.label { fill: var(--color-text); font-family: var(--font-ui); font-size: 13px; font-weight: 600; }
.label--muted { fill: var(--color-muted); font-weight: 500; }
.card { fill: var(--color-surface-raised); stroke: var(--color-border); stroke-width: 1.5; }
.card--changed { stroke: var(--color-accent); stroke-width: 2.5; }
.card-text { fill: var(--color-text); font-family: var(--font-ui); font-size: 12px; font-weight: 600; }
.link { fill: none; stroke: var(--color-border); stroke-width: 2; stroke-dasharray: 5 5; }
.break { stroke: var(--color-accent); stroke-width: 2.5; stroke-linecap: round; }
.source { transform-box: fill-box; transform-origin: center; transform: rotate(-4deg); }
.axis { stroke: var(--color-border); stroke-width: 2; }
.axis-text { fill: var(--color-muted); font-family: var(--font-ui); font-size: 11px; }
.value { fill: var(--color-accent); transform-box: fill-box; transform-origin: 50% 100%; }

.motion .in .source { animation: stale-shift 0.6s 0.6s cubic-bezier(0.2, 0.8, 0.2, 1) both; }
.motion .in .break { animation: stale-pop 0.3s 1.2s ease-out both; }
.motion .in .value { animation: stale-grow 0.5s ease-out both; animation-delay: calc(1.5s + var(--m) * 0.35s); }
@keyframes stale-shift { from { transform: none; } }
@keyframes stale-pop { from { opacity: 0; } }
@keyframes stale-grow { from { transform: scaleY(0); } }
</style>
