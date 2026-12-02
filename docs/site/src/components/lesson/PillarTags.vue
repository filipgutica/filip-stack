<script setup lang="ts">
import { lessonPillars } from "./pillars";

// Links to the pillar sections. Each shows the pillar's numbered tile, the
// same mark the "How it fits together" map uses, and its title, so a tag
// reads on its own wherever it appears.
const { pillars } = defineProps<{ pillars: readonly number[] }>();
const tags = (numbers: readonly number[]) =>
  numbers.map((number) => {
    const { title, file } = lessonPillars[number - 1]!;
    return { number, title, anchor: `#${file.replace(/\.md$/, "")}` };
  });
</script>

<template>
  <span class="pillar-tags">
    <a
      v-for="tag in tags(pillars)"
      :key="tag.number"
      class="pillar-tag"
      :href="tag.anchor"
      :aria-label="`Pillar ${tag.number}: ${tag.title}`"
    ><span class="pillar-tag__tile" aria-hidden="true">{{ tag.number }}</span>{{ tag.title }}</a>
  </span>
</template>

<style scoped>
.pillar-tags { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-3); }
.pillar-tag { display: inline-flex; align-items: center; gap: var(--space-1); color: var(--color-muted); font-size: var(--text-xs); overflow-wrap: anywhere; }
.pillar-tag__tile { display: inline-grid; flex: none; place-items: center; box-sizing: border-box; min-width: 1.25rem; min-height: 1.25rem; padding-inline: 0.2em; line-height: 1.1; border: 1px solid var(--color-border); border-radius: var(--radius-inline); background: var(--color-surface-raised); color: var(--color-text); font-variant-numeric: tabular-nums; font-weight: var(--weight-semibold); }
@media (hover: hover) { .pillar-tag:hover { color: var(--color-text); } }
</style>
