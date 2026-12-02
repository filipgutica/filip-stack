<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import { UiButton } from "@filipgutica/ui";

// After a jump through an in-page link, offers a way back to where the reader
// was: the scroll position and the link itself, so keyboard focus returns too.
// Browser Back still works; this makes the way back visible.
const { within } = defineProps<{ within?: HTMLElement }>();
const origin = ref<{ y: number; link: HTMLAnchorElement; hash: string; section: string }>();

const remember = (event: MouseEvent) => {
  if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = (event.target as Element | null)?.closest?.<HTMLAnchorElement>('a[href^="#"]');
  if (!link || !within?.contains(link)) return;
  // The section the reader left is named by the last heading before the link.
  const heading = [...within.querySelectorAll("h1, h2")]
    .filter((node) => node.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING)
    .at(-1);
  const section = heading?.textContent?.trim() || "where you were";
  origin.value = { y: window.scrollY, link, hash: link.hash, section };
};
const forget = () => {
  origin.value = undefined;
};
// The jump itself fires popstate; only a move away from its target, such as
// the browser's own Back, means the reader no longer needs the button.
const leftTarget = () => {
  if (origin.value && location.hash !== origin.value.hash) forget();
};
const back = () => {
  const { y, link } = origin.value!;
  forget();
  link.focus({ preventScroll: true });
  // Instant, like the jump out: a smooth scroll back through the pinned
  // timeline lands short of where the reader was.
  window.scrollTo({ top: y, behavior: "instant" });
};
onMounted(() => {
  document.addEventListener("click", remember);
  window.addEventListener("popstate", leftTarget);
});
onBeforeUnmount(() => {
  document.removeEventListener("click", remember);
  window.removeEventListener("popstate", leftTarget);
});
</script>

<template>
  <div v-if="origin" class="return-link">
    <UiButton variant="secondary" size="compact" @click="back">
      <span aria-hidden="true">↩</span> Back to {{ origin.section }}
    </UiButton>
  </div>
</template>

<style scoped>
.return-link { position: fixed; inset-block-end: max(var(--space-4), env(safe-area-inset-bottom)); inset-inline: var(--space-4); z-index: 10; display: flex; justify-content: center; pointer-events: none; }
.return-link > * { max-width: 100%; pointer-events: auto; overflow-wrap: anywhere; }
</style>
