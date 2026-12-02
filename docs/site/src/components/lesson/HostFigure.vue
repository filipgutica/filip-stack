<script setup lang="ts">
// Where each piece sits, top to bottom along one change: AGENTS.md, loaded
// every session, and skills and docs, loaded when a task needs them, feed the
// host; the sandbox surrounds the agent, a deny rule keeps it out of .env, the
// Stop hook guards its exit, and required CI guards the main branch. Motion
// builds the stack in that order; the base styles are the final state. HTML
// rather than SVG, so labels wrap at any text size.
</script>

<template>
  <div
    class="host-map"
    role="img"
    aria-label="AGENTS.md, loaded every session, and skills and docs, loaded when a task needs them, feed the host. Inside the host, a sandbox surrounds the agent, and a deny rule blocks .env. The Stop hook sends failing checks back before the agent finishes. Required CI then blocks a failing merge into the main branch."
  >
    <div class="host-map__sources" style="--n: 0">
      <div class="host-map__item"><code>AGENTS.md</code><small>loaded every session</small></div>
      <div class="host-map__item"><span>Skills, <code>docs/</code></span><small>loaded when a task needs them</small></div>
    </div>
    <span class="host-map__arrow" style="--n: 1" aria-hidden="true" />
    <div class="host-map__host" style="--n: 1">
      <span class="host-map__label">Host: Claude Code or Codex</span>
      <div class="host-map__row">
        <div class="host-map__sandbox" style="--n: 2">
          <span class="host-map__label">Sandbox</span>
          <div class="host-map__agent">Agent</div>
        </div>
        <div class="host-map__item host-map__deny" style="--n: 3">
          <span><span class="host-map__x" aria-hidden="true">✕</span> <code>.env</code></span><small>deny rule blocks it</small>
        </div>
      </div>
      <div class="host-map__gate" style="--n: 4">
        <strong><code>Stop</code> hook</strong><small>sends failing checks back before done</small>
      </div>
    </div>
    <span class="host-map__arrow" style="--n: 5" aria-hidden="true" />
    <div class="host-map__gate host-map__gate--ci" style="--n: 5">
      <strong>Required CI</strong><small>blocks a failing merge</small>
    </div>
    <span class="host-map__arrow" style="--n: 6" aria-hidden="true" />
    <div class="host-map__item host-map__main" style="--n: 6">Main branch</div>
  </div>
</template>

<style scoped>
.host-map { display: grid; justify-items: center; max-width: 30rem; font-size: var(--text-sm); }
.host-map > *, .host-map__row > * { min-width: 0; max-width: 100%; }
.host-map small, .host-map__label { color: var(--color-muted); font-size: var(--text-xs); line-height: 1.3; }
.host-map__label { justify-self: start; max-width: 100%; font-weight: var(--weight-semibold); overflow-wrap: anywhere; }
.host-map__item { display: grid; justify-items: center; gap: 2px; padding: var(--space-2) var(--space-3); border: 1.5px solid var(--color-border-subtle); border-radius: var(--radius-inline); background: var(--color-surface-raised); text-align: center; overflow-wrap: anywhere; }
.host-map__sources { display: flex; flex-wrap: wrap; justify-content: center; gap: var(--space-3); }
.host-map__sources > * { flex: 0 1 auto; min-width: 0; }
.host-map__arrow { width: 0; height: var(--space-6); border-inline-start: 1.5px solid var(--color-border); position: relative; }
.host-map__arrow::after { content: ""; position: absolute; bottom: 0; left: -5px; border: 4.5px solid transparent; border-top: 6px solid var(--color-border); border-bottom: 0; }
.host-map__host { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-3); width: 100%; padding: var(--space-3); border: 1.5px solid var(--color-border); border-radius: var(--radius-panel); }
.host-map__row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-3); }
.host-map__sandbox { display: grid; min-width: 0; gap: var(--space-2); flex: 1 1 min(9rem, 100%); padding: var(--space-2) var(--space-3) var(--space-3); border: 1.5px dashed var(--color-border); border-radius: var(--radius-inline); }
.host-map__agent { justify-self: center; max-width: 100%; padding: var(--space-2) var(--space-3); overflow-wrap: anywhere; border-radius: 999px; background: var(--color-surface-raised); border: 2px solid var(--color-accent); color: var(--color-text); font-weight: var(--weight-semibold); }
.host-map__deny { flex: 0 1 auto; }
.host-map__x { color: var(--color-muted); font-weight: var(--weight-semibold); }
/* A gate is a bar the change must pass through. */
.host-map__gate { display: grid; justify-items: center; gap: 2px; width: 100%; padding: var(--space-2) var(--space-3); border-block: 3px solid var(--color-text); text-align: center; overflow-wrap: anywhere; }
.host-map__gate strong { color: var(--color-text); font-weight: var(--weight-semibold); }
.host-map__gate--ci { width: min(100%, 20rem); }
.host-map__main { font-weight: var(--weight-semibold); }

.motion .in .host-map > *, .motion .in .host-map__row > *, .motion .in .host-map__host > .host-map__gate { animation: host-in 0.4s ease-out both; animation-delay: calc(0.2s + var(--n, 0) * 0.3s); }
@keyframes host-in { from { opacity: 0; transform: translateY(-6px); } }
</style>
