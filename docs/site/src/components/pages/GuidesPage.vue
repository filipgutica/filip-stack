<script setup lang="ts">
import { UiBreadcrumbs, UiFigure } from "@filipgutica/ui";
import { formatGuideDate, guides, type Guide } from "../../guides";

const idOf = ({ href }: Guide) => `guide-${href.split("/").filter(Boolean).at(-1)}`;
</script>

<template>
  <section class="intro" aria-labelledby="guides-title">
    <UiBreadcrumbs :items="[{ label: 'Overview', href: '/filip-stack/' }, { label: 'Guides' }]" />
    <h1 id="guides-title">Guides</h1>
    <p class="lede">
      Long-form lessons on setting up a repository for coding agents and
      working with them.
    </p>
  </section>

  <ol class="guides" aria-labelledby="guides-title">
    <li v-for="guide in guides" :key="guide.href">
      <article class="guide" :aria-labelledby="idOf(guide)">
        <!-- The title link is the one way in for keyboards and screen readers; the art repeats it for pointers. -->
        <a class="guide__art" :href="guide.href" tabindex="-1" aria-hidden="true">
          <UiFigure><component :is="guide.art" /></UiFigure>
        </a>
        <div class="guide__text">
          <p class="guide__meta">
            <span>Guide</span>
            <time :datetime="guide.published">{{ formatGuideDate(guide.published) }}</time>
            <span>{{ guide.readingMinutes }} min read</span>
          </p>
          <h2 :id="idOf(guide)"><a :href="guide.href">{{ guide.title }}</a></h2>
          <p class="guide__summary">{{ guide.summary }}</p>
        </div>
      </article>
    </li>
  </ol>
</template>

<style scoped>
.guides { display: grid; max-width: none; padding: 0; list-style: none; border-top: 1px solid var(--color-border-subtle); container-type: inline-size; }
/* Rules sit between entries; the pager draws the closing one. */
.guides > li + li { border-top: 1px solid var(--color-border-subtle); }
.guide { display: grid; grid-template-columns: minmax(0, 5fr) minmax(0, 7fr); gap: var(--space-8); align-items: center; padding-block: var(--space-8); }
/* The figure's label size, as the lesson sets it: it follows the reader's font size up to the 16.8px its layout was checked at. */
.guide__art { display: block; color: inherit; --figure-text: min(var(--text-xs), 16.8px); }
.guide__art :deep(.fg-figure__plate) { display: grid; place-items: center; padding: var(--space-6) var(--space-4); }
.guide__text { display: grid; gap: var(--space-3); align-content: start; }
.guide__meta { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-3); color: var(--color-muted); font-size: var(--text-sm); }
.guide__meta > * + *::before { content: "·" / ""; margin-inline-end: var(--space-3); }
/* At large text sizes on a phone, a long word in the title breaks rather than widening the page. */
.guide h2 { font-size: var(--text-2xl); line-height: 1.15; overflow-wrap: anywhere; }
.guide h2 a { color: var(--color-text); text-decoration: none; }
.guide h2 a:hover { text-decoration: underline; }
.guide__summary { max-width: var(--measure); color: var(--color-muted); font-size: var(--text-reading); }
/* The entry stacks on its own width, so it follows the frame rather than a new viewport breakpoint. */
@media (max-width: 640px) {
  .guide__art { --figure-text: min(calc(var(--text-xs) * 1.4), 16.8px); }
}
@container (max-width: 40rem) {
  .guide { grid-template-columns: minmax(0, 1fr); gap: var(--space-5); padding-block: var(--space-6); }
}
</style>
