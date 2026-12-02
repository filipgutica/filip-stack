<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import { UiButton } from "@filipgutica/ui";

// After a jump to a place in the story through an in-page link, from the story
// itself or from the page's contents, offers a way back to where the reader
// was: the scroll position, the address, and the link, so keyboard focus
// returns too. The button follows the destination in the focus order, so Tab
// from the destination reaches it. Browser Back still works the same way.
const { within } = defineProps<{ within?: HTMLElement }>();
type Origin = { y: number; link: HTMLAnchorElement; from: string; hash: string; section: string };
const origin = ref<Origin>();
// The button's place in the focus order: an empty element right after the
// destination, which the button teleports into.
const slot = ref<HTMLElement>();
// Hidden until the destination stops moving: a slide's reveal animation moves
// it with a transform, which also moves a fixed button inside it.
const settled = ref(false);
let returning: Origin | undefined;

// The section the reader is leaving: the last heading before the link, or for
// a link outside the story, the last heading above the top of the screen.
const sectionOf = (link: HTMLAnchorElement) => {
  const headings = [...within!.querySelectorAll("h1, h2")];
  const before = within!.contains(link)
    ? headings.filter((node) => node.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING)
    : headings.filter((node) => node.getBoundingClientRect().top <= 1);
  return before.at(-1)?.textContent?.trim() || "where you were";
};
const placeSlot = async (target: Element) => {
  slot.value?.remove();
  const element = document.createElement("div");
  element.className = "return-link-slot";
  // No box of its own, so a slide's reveal, which fades and moves each of its
  // children, never applies to the slot.
  element.style.display = "contents";
  target.after(element);
  slot.value = element;
  settled.value = false;
  // The reveal starts when the slide scrolls into view, a moment after the jump.
  await new Promise((resolve) => setTimeout(resolve, 100));
  const moving = [];
  for (let node = element.parentElement; node; node = node.parentElement) moving.push(...node.getAnimations());
  await Promise.allSettled(moving.map((animation) => animation.finished));
  if (slot.value === element) settled.value = true;
};
const remember = (event: MouseEvent) => {
  if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = (event.target as Element | null)?.closest?.<HTMLAnchorElement>('a[href^="#"]');
  const target = link?.hash && document.getElementById(decodeURIComponent(link.hash.slice(1)));
  if (!link || !target || !within?.contains(target)) return;
  origin.value = { y: window.scrollY, link, from: location.hash, hash: link.hash, section: sectionOf(link) };
  void placeSlot(target);
};
const forget = () => {
  origin.value = undefined;
  slot.value?.remove();
  slot.value = undefined;
};
const restore = ({ y, link }: Origin) => {
  link.focus({ preventScroll: true });
  // Instant, like the jump out: a smooth scroll back through the pinned
  // timeline lands short of where the reader was.
  window.scrollTo({ top: y, behavior: "instant" });
};
const back = () => {
  const jump = origin.value!;
  forget();
  // A jump that changed the address added a history entry: step back through
  // it, so the address returns too, and restore once the browser is there.
  if (jump.from !== jump.hash && location.hash === jump.hash) {
    returning = jump;
    history.back();
  } else restore(jump);
};
const onPopState = () => {
  if (returning) {
    restore(returning);
    returning = undefined;
  } else if (origin.value && location.hash !== origin.value.hash) forget();
};
onMounted(() => {
  document.addEventListener("click", remember);
  window.addEventListener("popstate", onPopState);
});
onBeforeUnmount(() => {
  document.removeEventListener("click", remember);
  window.removeEventListener("popstate", onPopState);
  forget();
});
</script>

<template>
  <Teleport v-if="origin && slot && settled" :to="slot">
    <div class="return-link">
      <UiButton variant="secondary" size="compact" @click="back">
        <span aria-hidden="true">↩</span> Back to {{ origin.section }}
      </UiButton>
    </div>
  </Teleport>
</template>

<style scoped>
.return-link { position: fixed; inset-block-end: max(var(--space-4), env(safe-area-inset-bottom)); inset-inline: var(--space-4); z-index: 10; display: flex; justify-content: center; pointer-events: none; }
.return-link > * { max-width: 100%; pointer-events: auto; overflow-wrap: anywhere; }
</style>
