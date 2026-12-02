<script setup lang="ts">
// Six parties around one change, each with the part it does. The list under
// the figure says how; the figure shows that the work is shared. Motion
// brings in the change, then each party with its spoke; the base styles are
// the final state. HTML rather than SVG, so names wrap at any text size.
const sides = [
  [
    { who: "You and your team", part: "build it" },
    { who: "The coding agent", part: "works in it" },
    { who: "Tools and CI", part: "enforce it" },
  ],
  [
    { who: "A reviewer agent", part: "reviews the diff" },
    { who: "A person", part: "checks the proof, signs off" },
    { who: "This skill", part: "audits it" },
  ],
];
</script>

<template>
  <div class="cast-hub-frame">
  <div
    class="cast-hub"
    role="img"
    aria-label="Six parties around one change: you and your team build the environment, the coding agent works in it, tools and CI enforce it, a reviewer agent reviews the diff, a person checks the proof and signs off, and this skill audits it."
  >
    <ul v-for="(side, sideIndex) in sides" :key="sideIndex" class="cast-hub__side" :class="`cast-hub__side--${sideIndex ? 'end' : 'start'}`">
      <li v-for="(member, index) in side" :key="member.who" :style="{ '--n': sideIndex * 3 + index }">
        <strong>{{ member.who }}</strong>
        <span>{{ member.part }}</span>
      </li>
    </ul>
    <div class="cast-hub__core">One change</div>
  </div>
  </div>
</template>

<style scoped>
.cast-hub { --spoke: clamp(0.75rem, 4vw, 2rem); display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); grid-template-areas: "start core end"; align-items: stretch; max-width: 40rem; font-size: var(--text-sm); }
.cast-hub__side { display: grid; gap: var(--space-3); margin: 0; padding: 0; list-style: none; }
.cast-hub__side--start { grid-area: start; }
.cast-hub__side--end { grid-area: end; }
.cast-hub__side li { position: relative; display: grid; gap: 2px; padding: var(--space-2) var(--space-3); border: 1.5px solid var(--color-border-subtle); border-radius: var(--radius-inline); background: var(--color-surface-raised); overflow-wrap: anywhere; }
.cast-hub__side strong { color: var(--color-text); font-weight: var(--weight-semibold); line-height: 1.25; }
.cast-hub__side span { color: var(--color-muted); font-size: var(--text-xs); line-height: 1.3; }
/* Each party's spoke runs from its card to the change in the middle. */
.cast-hub__side li::after { content: ""; position: absolute; top: 50%; width: var(--spoke); border-top: 1.5px solid var(--color-border); }
.cast-hub__side--start li::after { left: 100%; transform-origin: 0 0; }
.cast-hub__side--end li::after { right: 100%; transform-origin: 100% 0; }
.cast-hub__core { grid-area: core; display: grid; place-items: center; width: 5.5rem; margin-inline: var(--spoke); padding: var(--space-2); border: 2px solid var(--color-accent); border-radius: 999px; color: var(--color-text); font-weight: var(--weight-semibold); line-height: 1.25; text-align: center; overflow-wrap: anywhere; }
.cast-hub-frame { container-type: inline-size; }
/* On a narrow figure the change heads two columns of parties, without spokes. */
@container (max-width: 30rem) {
  .cast-hub { --spoke: 0px; grid-template-columns: repeat(2, minmax(0, 1fr)); grid-template-areas: "core core" "start end"; gap: var(--space-3); font-size: var(--text-xs); }
  .cast-hub__core { justify-self: center; width: auto; margin: 0; padding-inline: var(--space-4); }
  .cast-hub__side li { padding: var(--space-2); }
  .cast-hub__side li::after { display: none; }
}

.motion .in .cast-hub__core { animation: cast-pop 0.45s cubic-bezier(0.2, 0.8, 0.2, 1) both; animation-delay: 0.2s; }
.motion .in .cast-hub__side li { animation: cast-in 0.4s ease-out both; animation-delay: calc(0.6s + var(--n) * 0.18s); }
.motion .in .cast-hub__side li::after { animation: cast-spoke 0.3s ease-out both; animation-delay: calc(0.8s + var(--n) * 0.18s); }
@keyframes cast-pop { from { opacity: 0; transform: scale(0.85); } }
@keyframes cast-in { from { opacity: 0; } }
@keyframes cast-spoke { from { transform: scaleX(0); } }
</style>
