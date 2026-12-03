<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { UiButton } from "@filipgutica/ui";

// After a jump to a place in the story through an in-page link, from the story
// itself or from the page's contents, offers a way back to where the reader
// was: the scroll position, the address, and the link, so keyboard focus
// returns too. The button follows the destination in the focus order, so Tab
// from the destination reaches it. The destination's slides show at once
// instead of sliding in, since a slide's reveal transform would also move the
// fixed button, and so do the slides the jump glides past. Browser Back still works the same way. While the button shows,
// the page gains room at its end, as tall as the button and its gaps, so the
// button never covers the footer, and the button goes away once the reader
// scrolls back to where they were.
const { within } = defineProps<{ within?: HTMLElement }>();
type Origin = { y: number; link: HTMLAnchorElement; fallback?: HTMLElement; from: string; hash: string; section: string };
const origin = ref<Origin>();
// The button's place in the focus order: an empty element right after the
// destination, which the button teleports into.
const slot = ref<HTMLElement>();
// The fixed bar that holds the button.
const bar = ref<HTMLElement>();
let returning: Origin | undefined;
// The button that opened a drawer, noted before the click closes the drawer.
let opener: HTMLElement | null = null;
// Which side of the origin, above (-1) or below (1), the reader went a screen
// or more away to after the jump; 0 until they have.
let side = 0;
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
  // The jump glides past every slide between the screen and the destination,
  // too fast for each to fade in, so those show at once as well; the glide
  // would reveal them all by the time it lands anyway.
  const top = target.getBoundingClientRect().top;
  const [from, to] = [Math.min(0, top), Math.max(window.innerHeight, top)];
  for (const slide of within!.querySelectorAll(".reveal")) {
    const { top: start, bottom: end } = slide.getBoundingClientRect();
    if (end > from && start < to) slide.classList.add("arrived");
  }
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
  side = 0;
  placeSlot(target);
};
// A reader who went at least a screen away and then scrolled back within a
// quarter screen of where they were, or past it in one move, has found their
// way back without it. If the button had focus, focus returns to where the
// reader left, without moving the page.
const onScroll = () => {
  const jump = origin.value;
  if (!jump) return;
  const offset = window.scrollY - jump.y;
  const near = Math.abs(offset) < window.innerHeight / 4;
  // Checked before the side updates, so a scroll that lands far past the
  // origin counts as crossing it.
  const crossed = Math.sign(offset) === -side;
  if (!side || !(near || crossed)) {
    if (Math.abs(offset) > window.innerHeight) side = Math.sign(offset);
    return;
  }
  const focused = bar.value?.contains(document.activeElement);
  forget();
  if (focused) focusOrigin(jump);
};
const forget = () => {
  origin.value = undefined;
  slot.value?.remove();
  slot.value = undefined;
};
// The button's rendered height, which grows when its label wraps, for the room
// the page keeps at its end (see the unscoped style below). Set as the button
// appears, so the first scroll to the end already has the room.
watch(
  bar,
  (element, _, onCleanup) => {
    if (!element) return;
    const measure = () => document.body.style.setProperty("--return-link-height", `${element.offsetHeight}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    onCleanup(() => {
      observer.disconnect();
      document.body.style.removeProperty("--return-link-height");
    });
  },
  { flush: "post" },
);
// The first of these that can take focus gets it: the link itself, or
// for a link in the page's contents, which can go away when the layout changes,
// such as when a phone turns or a window resizes, the button that opened its
// drawer, the contents button on a phone, the contents link to the same place
// on a wider screen, or the summary of the closed disclosure that holds it on
// a medium one.
const focusOrigin = ({ link, fallback }: Origin) => {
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
  // A hidden element refuses focus, so the first that takes it wins.
  for (const node of [link, ...contents]) {
    node?.focus({ preventScroll: true });
    if (node && document.activeElement === node) return;
  }
};
const restore = (jump: Origin) => {
  // Instant, even though in-page jumps glide: a smooth scroll back through the
  // pinned timeline lands short of where the reader was.
  window.scrollTo({ top: jump.y, behavior: "instant" });
  focusOrigin(jump);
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
    // On the next frame: when Back interrupts a glide, the browser's own scroll
    // for the history step would otherwise land after this one.
    const jump = returning;
    returning = undefined;
    requestAnimationFrame(() => restore(jump));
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
    <div ref="bar" class="return-link">
      <UiButton variant="secondary" size="compact" @click="back">
        <span aria-hidden="true">↩</span> Back to {{ origin.section }}
      </UiButton>
    </div>
  </Teleport>
</template>

<style>
/* Room at the end of the page while the button shows, so the footer can scroll
 * clear of it: the button's height and its gap from the bottom of the screen,
 * which follows the live safe-area inset, on both sides of it. */
body:has(.return-link) { padding-block-end: calc(var(--return-link-height, 2.75rem) + 2 * max(var(--space-4), env(safe-area-inset-bottom))); }
</style>

<style scoped>
.return-link { position: fixed; inset-block-end: max(var(--space-4), env(safe-area-inset-bottom)); inset-inline: var(--space-4); z-index: 10; display: flex; justify-content: center; pointer-events: none; }
.return-link > * { max-width: 100%; pointer-events: auto; overflow-wrap: anywhere; }
</style>
