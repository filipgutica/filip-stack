<script setup lang="ts">
// Review the proof, not the code. The reviewer's focus (the accent frame)
// starts on the diff, moves to the proof, and checks it off row by row while
// the diff fades back. The base styles are that final state.
const diffLines = [92, 118, 64, 104, 120, 80, 110, 56, 98, 74];
const rows = [
  { label: "End result", y: 56 },
  { label: "Reproducible run", y: 108 },
  { label: "Key metrics", y: 160 },
];
</script>

<template>
  <svg
    class="proof-figure"
    viewBox="0 0 432 214"
    role="img"
    aria-label="A person's review moves from the diff to the proof: the end result, a reproducible run, and key metrics, each checked."
  >
    <g class="diff">
      <text class="title" x="8" y="18">The diff</text>
      <rect class="panel" x="8" y="30" width="200" height="176" rx="8" />
      <rect
        v-for="(width, index) in diffLines"
        :key="index"
        class="code"
        x="22"
        :y="46 + index * 15"
        :width="width"
        height="5"
        rx="2.5"
      />
    </g>
    <g class="proof">
      <text class="title" x="224" y="18">The proof</text>
      <rect class="panel" x="224" y="30" width="200" height="176" rx="8" />
      <g v-for="(row, index) in rows" :key="row.label" :style="{ '--n': index }">
        <text class="row" x="236" :y="row.y">{{ row.label }}</text>
        <circle class="check" cx="408" :cy="row.y - 5" r="9" />
        <path class="tick" :d="`M403.5 ${row.y - 5} l3 3 l5.5 -6`" />
      </g>
      <!-- End result: a frame with the change in it. -->
      <rect class="art" x="236" y="64" width="44" height="22" rx="3" />
      <rect class="art art--accent" x="242" y="72" width="22" height="6" rx="2" />
      <!-- Reproducible run: fails before the change, passes after it. -->
      <text class="run" x="236" y="132">fail</text>
      <text class="run" x="274" y="132">→</text>
      <text class="run run--pass" x="294" y="132">pass</text>
      <!-- Key metrics: three bars under a dashed budget line. -->
      <path class="budget" d="M236 168 H312" />
      <rect class="art art--accent" x="240" y="176" width="12" height="18" rx="2" />
      <rect class="art art--accent" x="260" y="172" width="12" height="22" rx="2" />
      <rect class="art art--accent" x="280" y="180" width="12" height="14" rx="2" />
    </g>
    <rect class="focus" x="218" y="24" width="212" height="188" rx="11" />
  </svg>
</template>

<style scoped>
.proof-figure { display: block; width: 100%; max-width: 34rem; height: auto; overflow: visible; }
.title, .row, .run { font-family: var(--font-ui); }
.title { fill: var(--color-muted); font-size: var(--figure-text, var(--text-xs)); font-weight: 600; }
.row { fill: var(--color-text); font-size: var(--figure-text, var(--text-xs)); font-weight: 500; }
.run { fill: var(--color-muted); font-size: var(--figure-text, var(--text-xs)); }
.run--pass { fill: var(--color-text); font-weight: 600; }
.panel { fill: var(--color-surface-raised); stroke: var(--color-border-subtle); stroke-width: 1.5; }
.code { fill: var(--color-border); }
.art { fill: none; stroke: var(--color-border); stroke-width: 1.5; }
.art--accent { fill: var(--color-accent); stroke: none; opacity: 0.55; }
.budget { stroke: var(--color-muted); stroke-width: 1.5; stroke-dasharray: 4 3; }
.check { fill: var(--color-accent); }
.tick { fill: none; stroke: var(--color-accent-text); stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
.diff { opacity: 0.45; }
.focus { fill: none; stroke: var(--color-accent); stroke-width: 2.5; }

.motion .in .focus { animation: proof-move 1s 0.9s cubic-bezier(0.45, 0, 0.3, 1) both; }
.motion .in .diff { animation: proof-dim 0.6s 1.2s both; }
.motion .in :is(.check, .tick) { transform-box: fill-box; transform-origin: center; animation: proof-pop 0.35s both; animation-delay: calc(2.1s + var(--n) * 0.35s); }
@keyframes proof-move { from { transform: translateX(-216px); } }
@keyframes proof-dim { from { opacity: 1; } }
@keyframes proof-pop { from { transform: scale(0); } 70% { transform: scale(1.2); } }
</style>
