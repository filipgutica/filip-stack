<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import { UiButton } from "@filipgutica/ui";

// After a jump to a place in the story through an in-page link, from the story
// itself or from the page's contents, offers a way back to where the reader
// was: the scroll position, the address, and the link, so keyboard focus
// returns too. The button follows the destination in the focus order, so Tab
// from the destination reaches it. The destination's slides show at once
// instead of sliding in, since a slide's reveal transform would also move the
// fixed button. Browser Back still works the same way. While the button shows,
// the page gains room at its end so the button never covers the footer, and
// the button goes away once the reader scrolls back near where they were.
const { within } = defineProps<{ within?: HTMLElement }>();
type Origin = { y: number; link: HTMLAnchorElement; fallback?: HTMLElement; from: string; hash: string; section: string };
const origin = ref<Origin>();
// The button's place in the focus order: an empty element right after the
// destination, which the button teleports into.
const slot = ref<HTMLElement>();
let returning: Origin | undefined;
// The button that opened a drawer, noted before the click closes the drawer.
let opener: HTMLElement | null = null;
// How far from the origin the reader has been since the jump.
let farthest = 0;
const noteOpener = () => {
  opener = document.querySelector<HTMLElement>('button[aria-haspopup="dialog"][aria-expanded="true"]');
};

// The section the reader is leaving: the last heading before the link, or for
// a link outside the story, the last heading above the top of the screen.
const sectionOf = (link: HTMLAnchorElement) => {
  const headings = [...within!.querySelectorAll("h1, h2")];
  const before = within!.contains(link)
    ? headings.filter((node) => node.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING)
    : headings.filter((node) => node.getBoundingClientRect().top <= 1);
  return before.at(-1)?.textContent?.trim() || "where you were";
};
const placeSlot = (target: Element) => {
  slot.value?.remove();
  const element = document.createElement("div");
  element.className = "return-link-slot";
  // No box of its own, so a slide's reveal, which fades and moves each of its
  // children, never applies to the slot.
  element.style.display = "contents";
  target.after(element);
  slot.value = element;
  for (let slide = target.closest(".reveal"); slide; slide = slide.parentElement?.closest(".reveal") ?? null)
    slide.classList.add("arrived");
};
const remember = (event: MouseEvent) => {
  if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = (event.target as Element | null)?.closest?.<HTMLAnchorElement>('a[href^="#"]');
  const target = link?.hash && document.getElementById(decodeURIComponent(link.hash.slice(1)));
  if (!link || !target || !within?.contains(target)) return;
  // A link in a drawer, such as the contents on a phone, goes away when the
  // drawer closes; focus then returns to the button that opened the drawer.
  const fallback = link.closest('[role="dialog"]') ? opener : null;
  origin.value = { y: window.scrollY, link, fallback: fallback ?? undefined, from: location.hash, hash: link.hash, section: sectionOf(link) };
  farthest = 0;
  placeSlot(target);
};
// A reader who went at least a screen away and then scrolled back within a
// quarter screen of where they were has found their way back without it.
const onScroll = () => {
  if (!origin.value) return;
  const distance = Math.abs(window.scrollY - origin.value.y);
  farthest = Math.max(farthest, distance);
  if (farthest > window.innerHeight && distance < window.innerHeight / 4) forget();
};
const forget = () => {
  origin.value = undefined;
  slot.value?.remove();
  slot.value = undefined;
};
const restore = ({ y, link, fallback }: Origin) => {
  // A link in the story stays put. A link in the page's contents can go away
  // when the layout changes, such as when a phone turns or a window resizes:
  // focus then goes to the first of these the reader can still see: the button
  // that opened its drawer, the contents button on a phone, or the contents
  // link to the same place on a wider screen, or the summary of the closed
  // disclosure that holds it on a medium one.
  const sameLinks = [...document.querySelectorAll<HTMLElement>(`a[href="${link.getAttribute("href")}"]`)].filter(
    (node) => !within!.contains(node),
  );
  const contents = within!.contains(link)
    ? []
    : [
        fallback,
        ...document.querySelectorAll<HTMLElement>('button[aria-haspopup="dialog"]'),
        ...sameLinks.flatMap((node) => [node, node.closest("details:not([open])")?.querySelector<HTMLElement>("summary")]),
      ];
  // Instant, like the jump out: a smooth scroll back through the pinned
  // timeline lands short of where the reader was. Scroll first, so the reader
  // gets back even in a browser without checkVisibility.
  window.scrollTo({ top: y, behavior: "instant" });
  [link, ...contents].find((node) => node?.isConnected && node.checkVisibility?.())?.focus({ preventScroll: true });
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
  document.addEventListener("click", noteOpener, true);
  document.addEventListener("click", remember);
  window.addEventListener("popstate", onPopState);
  window.addEventListener("scroll", onScroll, { passive: true });
});
onBeforeUnmount(() => {
  document.removeEventListener("click", noteOpener, true);
  document.removeEventListener("click", remember);
  window.removeEventListener("popstate", onPopState);
  window.removeEventListener("scroll", onScroll);
  forget();
});
</script>

<template>
  <Teleport v-if="origin && slot" :to="slot">
    <div class="return-link">
      <UiButton variant="secondary" size="compact" @click="back">
        <span aria-hidden="true">↩</span> Back to {{ origin.section }}
      </UiButton>
    </div>
  </Teleport>
</template>

<style>
/* Room at the end of the page for the button, so the footer can scroll clear
 * of it: the button's 2.75rem (44px) height and its gap on both sides. */
body:has(.return-link) { padding-block-end: calc(2 * max(var(--space-4), env(safe-area-inset-bottom)) + 2.75rem); }
</style>

<style scoped>
.return-link { position: fixed; inset-block-end: max(var(--space-4), env(safe-area-inset-bottom)); inset-inline: var(--space-4); z-index: 10; display: flex; justify-content: center; pointer-events: none; }
.return-link > * { max-width: 100%; pointer-events: auto; overflow-wrap: anywhere; }
</style>
