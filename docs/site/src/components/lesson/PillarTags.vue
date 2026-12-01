<script setup lang="ts">
import { lessonPillars } from "./pillars";

// Links to the pillar sections, tagged by number with the title on hover.
const { pillars } = defineProps<{ pillars: readonly number[] }>();
const anchor = (number: number) =>
  `#${lessonPillars[number - 1]!.file.replace(/\.md$/, "")}`;
const title = (number: number) => lessonPillars[number - 1]!.title;
</script>

<template>
  <span class="pillar-tags">
    <a v-for="number in pillars" :key="number" class="pillar-tag" :href="anchor(number)" :title="title(number)">Pillar {{ number }}</a>
  </span>
</template>

<style scoped>
.pillar-tags { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-2); }
.pillar-tag { color: var(--color-muted); font-size: var(--text-xs); }
@media (hover: hover) { .pillar-tag:hover { color: var(--color-text); } }
</style>
