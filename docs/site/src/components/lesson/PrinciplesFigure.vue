<script setup lang="ts">
import { principles } from "./pillars";

// Six principles build one picture: each chip slides in, a curve draws to the
// ring, and the ring gains that principle's segment. The final state is the
// whole ring. Segments use pathLength 1, so each one is a sixth less a gap.
const gap = 0.012;
const share = 1 / principles.length;
const chips = principles.map(({ name }, index) => ({ name, y: 10 + index * 40 }));
</script>

<template>
  <svg
    class="principles-figure"
    viewBox="0 0 460 250"
    role="img"
    aria-label="Six principles, from discoverability to simplicity, each add one segment to a single ring: an agent-ready environment."
  >
    <g v-for="(chip, index) in chips" :key="chip.name" class="chip" :style="{ '--n': index }">
      <rect x="2" :y="chip.y" width="250" height="30" rx="15" />
      <text x="14" :y="chip.y + 20">{{ chip.name }}</text>
      <path
        class="wire"
        :d="`M252 ${chip.y + 15} C 284 ${chip.y + 15}, 284 125, 318 125`"
        pathLength="1"
      />
    </g>
    <circle class="track" cx="388" cy="125" r="64" />
    <circle
      v-for="(chip, index) in chips"
      :key="`segment-${chip.name}`"
      class="segment"
      cx="388"
      cy="125"
      r="64"
      pathLength="1"
      :stroke-dasharray="`${share - gap} 1`"
      :stroke-dashoffset="-index * share"
      :style="{ '--n': index }"
    />
    <text class="centre" x="388" y="118" text-anchor="middle">Agent-ready</text>
    <text class="centre centre--muted" x="388" y="142" text-anchor="middle">environment</text>
  </svg>
</template>

<style scoped>
.principles-figure { display: block; width: 100%; max-width: 34rem; height: auto; }
.chip rect { fill: var(--color-surface-raised); stroke: var(--color-border-subtle); stroke-width: 1.5; }
.chip text, .centre { fill: var(--color-text); font-family: var(--font-ui); font-size: var(--figure-text, var(--text-xs)); font-weight: 500; }
.centre { font-weight: 600; }
.centre--muted { fill: var(--color-muted); font-weight: 500; }
.wire { fill: none; stroke: var(--color-border); stroke-width: 1.5; }
.track { fill: none; stroke: var(--color-border-subtle); stroke-width: 12; }
.segment { fill: none; stroke: var(--color-accent); stroke-width: 12; transform: rotate(-90deg); transform-origin: 388px 125px; }

.motion .in .chip { animation: principles-slide 0.5s both; animation-delay: calc(0.3s + var(--n) * 0.35s); }
.motion .in .wire { stroke-dasharray: 1; stroke-dashoffset: 1; animation: principles-draw 0.5s forwards; animation-delay: calc(0.6s + var(--n) * 0.35s); }
.motion .in .segment { animation: principles-fill 0.45s both; animation-delay: calc(0.95s + var(--n) * 0.35s); }
@keyframes principles-slide { from { opacity: 0; transform: translateX(-14px); } }
@keyframes principles-draw { to { stroke-dashoffset: 0; } }
@keyframes principles-fill { from { stroke-dasharray: 0 1; } }
</style>
