<script setup lang="ts">
// Where to start: one path forks. An existing repository leads to an audit; a
// new project leads to the gates, added before the code. An agent takes each
// branch. The base styles are the final state.
const branches = [
  { y: 52, from: ["Existing", "repository"], to: ["Audit it"] },
  { y: 140, from: ["New project"], to: ["Gates", "before code"] },
].map((branch) => ({ ...branch, d: `M31 96 C 80 96, 80 ${branch.y}, 130 ${branch.y} H279` }));
</script>

<template>
  <svg
    class="start-figure"
    viewBox="0 0 424 180"
    role="img"
    aria-label="Two ways to start: audit an existing repository, or add the gates before you write code on a new project."
  >
    <circle class="node" cx="24" cy="96" r="7" />
    <g v-for="(branch, index) in branches" :key="branch.y" :style="{ '--branch': index }">
      <path class="draw" :d="branch.d" pathLength="1" />
      <text class="label label--muted">
        <tspan v-for="(line, row) in branch.from" :key="line" x="138" :y="branch.y - 12 - (branch.from.length - 1 - row) * 20">{{ line }}</tspan>
      </text>
      <circle class="end" cx="290" :cy="branch.y" r="11" />
      <path class="tick" :d="`M284 ${branch.y} l4 4 l8 -9`" pathLength="1" />
      <text class="label">
        <tspan v-for="(line, row) in branch.to" :key="line" x="310" :y="branch.y + 5 - ((branch.to.length - 1) * 20) / 2 + row * 20">{{ line }}</tspan>
      </text>
      <circle class="agent" r="6" :style="{ offsetPath: `path('${branch.d}')` }" />
    </g>
  </svg>
</template>

<style scoped>
.start-figure { display: block; width: 100%; max-width: 34rem; height: auto; margin-top: var(--space-8); font-family: var(--font-ui); font-size: var(--figure-text, var(--text-xs)); }
.label { fill: var(--color-text); font-weight: var(--weight-semibold); }
.label--muted { fill: var(--color-muted); font-weight: var(--weight-medium); }
.node { fill: var(--color-accent); }
.draw { fill: none; stroke: var(--color-border); stroke-width: 2.5; stroke-linecap: round; }
.end { fill: var(--color-accent); }
.tick { fill: none; stroke: var(--color-accent-text); stroke-width: 2.5; stroke-linecap: round; stroke-linejoin: round; }
/* The agents only travel; the final state shows the two ticked ends. */
.agent { fill: var(--color-accent); offset-rotate: 0deg; opacity: 0; }

.motion .in .draw { stroke-dasharray: 1; stroke-dashoffset: 1; animation: start-draw 1.1s cubic-bezier(0.4, 0, 0.2, 1) forwards; animation-delay: calc(0.3s + var(--branch) * 0.35s); }
.motion .in .agent { animation: start-travel 1.2s cubic-bezier(0.4, 0, 0.2, 1) both; animation-delay: calc(0.3s + var(--branch) * 0.35s); }
.motion .in .tick { stroke-dasharray: 1; stroke-dashoffset: 1; animation: start-draw 0.35s ease-out forwards; animation-delay: calc(1.5s + var(--branch) * 0.35s); }
@keyframes start-draw { to { stroke-dashoffset: 0; } }
@keyframes start-travel {
  0% { opacity: 1; offset-distance: 0%; }
  92% { opacity: 1; offset-distance: 100%; }
  100% { opacity: 0; offset-distance: 100%; }
}
</style>
