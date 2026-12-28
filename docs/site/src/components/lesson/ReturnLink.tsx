import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Button } from "@filipgutica/react-ui";

type Origin = {
  y: number;
  link: HTMLAnchorElement;
  fallback?: HTMLElement;
  from: string;
  hash: string;
  section: string;
  /**
   * The button's place in the focus order: an empty element right after the
   * destination, which holds the button through a portal.
   */
  slot: HTMLElement;
};

// The section the reader is leaving: the last heading before the link, or for
// a link outside the story, the last heading above the top of the screen.
const sectionOf = ({ link, story }: { link: HTMLAnchorElement; story: HTMLElement }) => {
  const headings = [...story.querySelectorAll("h1, h2")];
  const before = story.contains(link)
    ? headings.filter((node) => node.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING)
    : headings.filter((node) => node.getBoundingClientRect().top <= 1);
  return before.at(-1)?.textContent?.trim() || "where you were";
};

const placeSlot = (target: Element) => {
  const slot = document.createElement("div");
  slot.className = "return-link-slot";
  // No box of its own, so a slide's reveal, which fades and moves each of its
  // children, never applies to the slot.
  slot.style.display = "contents";
  target.after(slot);
  return slot;
};

const showSlides = ({ target, story }: { target: Element; story: HTMLElement }) => {
  for (let slide = target.closest(".reveal"); slide; slide = slide.parentElement?.closest(".reveal") ?? null)
    slide.classList.add("arrived");
  // The jump glides past every slide between the screen and the destination,
  // too fast for each to fade in, so those show at once as well; the glide
  // would reveal them all by the time it lands anyway.
  const top = target.getBoundingClientRect().top;
  const [from, to] = [Math.min(0, top), Math.max(window.innerHeight, top)];
  for (const slide of story.querySelectorAll(".reveal")) {
    const { top: start, bottom: end } = slide.getBoundingClientRect();
    if (end > from && start < to) slide.classList.add("arrived");
  }
};

// The first of these that can take focus gets it: the link itself, or
// for a link in the page's contents, which can go away when the layout changes,
// such as when a phone turns or a window resizes, the button that opened its
// drawer, the contents button on a phone, the contents link to the same place
// on a wider screen, or the summary of the closed disclosure that holds it on
// a medium one.
const focusOrigin = ({ jump: { link, fallback }, story }: { jump: Origin; story: HTMLElement }) => {
  const sameLinks = [
    ...document.querySelectorAll<HTMLElement>(`a[href="${link.getAttribute("href")}"]`),
  ].filter((node) => !story.contains(node));
  const contents = story.contains(link)
    ? []
    : [
        fallback,
        ...document.querySelectorAll<HTMLElement>('button[aria-haspopup="dialog"]'),
        ...sameLinks.flatMap((node) => [
          node,
          node.closest("details:not([open])")?.querySelector<HTMLElement>("summary"),
        ]),
      ];
  // A hidden element refuses focus, so the first that takes it wins.
  for (const node of [link, ...contents]) {
    node?.focus({ preventScroll: true });
    if (node && document.activeElement === node) return;
  }
};

const isPlainClick = (event: MouseEvent) =>
  !(
    event.defaultPrevented ||
    event.button ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  );

/** The in-page link that a click follows into the story, and where it leads. */
const jumpOf = ({ event, story }: { event: MouseEvent; story: HTMLElement }) => {
  if (!isPlainClick(event)) return;
  const link = (event.target as Element | null)?.closest?.<HTMLAnchorElement>('a[href^="#"]');
  const target = link?.hash && document.getElementById(decodeURIComponent(link.hash.slice(1)));
  return link && target && story.contains(target) ? { link, target } : undefined;
};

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
export default function ReturnLink({ within }: { within: RefObject<HTMLElement | null> }) {
  // The page's listeners read the ref, which is current within one event; the
  // state draws the button.
  const origin = useRef<Origin>(undefined);
  const [shown, setShown] = useState<Origin>();
  // The fixed bar that holds the button.
  const bar = useRef<HTMLDivElement>(null);
  const returning = useRef<Origin>(undefined);

  const show = (jump: Origin | undefined) => {
    origin.current?.slot.remove();
    origin.current = jump;
    setShown(jump);
  };
  const restore = (jump: Origin) => {
    // Instant, even though in-page jumps glide: a smooth scroll back through the
    // pinned timeline lands short of where the reader was.
    window.scrollTo({ top: jump.y, behavior: "instant" });
    if (within.current) focusOrigin({ jump, story: within.current });
  };
  const back = () => {
    const jump = origin.current;
    if (!jump) return;
    show(undefined);
    // A jump that changed the address added a history entry: step back through
    // it, so the address returns too, and restore once the browser is there.
    if (jump.from !== jump.hash && location.hash === jump.hash) {
      returning.current = jump;
      history.back();
    } else restore(jump);
  };

  useEffect(() => {
    // The button that opened a drawer, noted before the click closes the drawer.
    let opener: HTMLElement | null = null;
    // Which side of the origin, above (-1) or below (1), the reader went a screen
    // or more away to after the jump; 0 until they have.
    let side = 0;
    const noteOpener = () => {
      opener = document.querySelector<HTMLElement>('button[aria-haspopup="dialog"][aria-expanded="true"]');
    };
    const remember = (event: MouseEvent) => {
      const story = within.current;
      const jump = story && jumpOf({ event, story });
      if (!jump) return;
      const { link, target } = jump;
      // A link in a drawer, such as the contents on a phone, goes away when the
      // drawer closes; focus then returns to the button that opened the drawer.
      const fallback = link.closest("dialog") ? opener : null;
      side = 0;
      show({
        y: window.scrollY,
        link,
        fallback: fallback ?? undefined,
        from: location.hash,
        hash: link.hash,
        section: sectionOf({ link, story }),
        slot: placeSlot(target),
      });
      showSlides({ target, story });
    };
    // A reader who went at least a screen away and then scrolled back within a
    // quarter screen of where they were, or past it in one move, has found their
    // way back without it. If the button had focus, focus returns to where the
    // reader left, without moving the page.
    const onScroll = () => {
      const jump = origin.current;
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
      const focused = bar.current?.contains(document.activeElement);
      show(undefined);
      if (focused && within.current) focusOrigin({ jump, story: within.current });
    };
    const onPopState = () => {
      const jump = returning.current;
      if (jump) {
        // On the next frame: when Back interrupts a glide, the browser's own scroll
        // for the history step would otherwise land after this one.
        returning.current = undefined;
        requestAnimationFrame(() => restore(jump));
      } else if (origin.current && location.hash !== origin.current.hash) show(undefined);
    };
    document.addEventListener("click", noteOpener, true);
    document.addEventListener("click", remember);
    window.addEventListener("popstate", onPopState);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      document.removeEventListener("click", noteOpener, true);
      document.removeEventListener("click", remember);
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener("scroll", onScroll);
      show(undefined);
    };
  }, []);

  // The button's rendered height, which grows when its label wraps, for the room
  // the page keeps at its end (see lesson.css). Set as the button appears, so the
  // first scroll to the end already has the room.
  useLayoutEffect(() => {
    const element = bar.current;
    if (!element) return;
    const measure = () =>
      document.body.style.setProperty("--return-link-height", `${element.offsetHeight}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
      document.body.style.removeProperty("--return-link-height");
    };
  }, [shown]);

  return shown
    ? createPortal(
        <div ref={bar} className="return-link">
          <Button variant="secondary" onClick={back}>
            <span aria-hidden="true">↩</span> Back to {shown.section}
          </Button>
        </div>,
        shown.slot,
      )
    : null;
}
