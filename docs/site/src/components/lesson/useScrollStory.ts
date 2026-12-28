import { useLayoutEffect, type RefObject } from "react";

/**
 * Runs the lesson's scroll story inside `root`:
 * - `.reveal` sections get `in` once they enter the viewport, and `[data-loop]`
 *   figures get `live` while on screen. Both only under the `motion` class,
 *   which is added when JavaScript runs and reduced motion is off, so the
 *   server-rendered page and reduced motion show every figure's final state.
 * - `progress` scales with the reading position.
 * - A sticky `.pin` list marks the `[data-stage]` whose `[data-step]` text is
 *   nearest the reading line on every frame. That changes state, not position,
 *   so it runs under reduced motion too.
 * - Printing removes `motion`, so a printed page shows every final state.
 */
export const useScrollStory = (
  root: RefObject<HTMLElement | null>,
  progress: RefObject<HTMLElement | null>,
) => {
  useLayoutEffect(() => {
    const story = root.current;
    if (!story) return;
    const cleanups: (() => void)[] = [];
    const listen = (type: string, handler: () => void) => {
      addEventListener(type, handler, { passive: true });
      cleanups.push(() => removeEventListener(type, handler));
    };
    story.classList.add("ready");

    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!reduce && "IntersectionObserver" in window) {
      story.classList.add("motion");
      const reveals = [...story.querySelectorAll<HTMLElement>(".reveal")];
      reveals.forEach((section) =>
        [...section.children].forEach((child, index) =>
          (child as HTMLElement).style.setProperty("--i", String(index)),
        ),
      );
      story.querySelectorAll<HTMLElement>(".stagger").forEach((list) =>
        [...list.children].forEach((child, index) =>
          (child as HTMLElement).style.setProperty("--i", String(index + 2)),
        ),
      );
      const revealObserver = new IntersectionObserver(
        (entries) =>
          entries.forEach((entry) => {
            if (!entry.isIntersecting) return;
            entry.target.classList.add("in");
            revealObserver.unobserve(entry.target);
          }),
        { threshold: 0.12 },
      );
      reveals.forEach((section) => revealObserver.observe(section));
      // `in` stays set after a figure leaves, so loops key on their own class.
      const liveObserver = new IntersectionObserver((entries) =>
        entries.forEach((entry) => entry.target.classList.toggle("live", entry.isIntersecting)),
      );
      story.querySelectorAll("[data-loop]").forEach((figure) => liveObserver.observe(figure));
      cleanups.push(() => revealObserver.disconnect(), () => liveObserver.disconnect());
      // A reveal still fading in when printing starts would print part-faded,
      // so finish whatever motion is running. Endless loops cannot finish.
      const pausePrint = () => {
        story.classList.remove("motion");
        for (const animation of story.getAnimations({ subtree: true }))
          if (animation.effect?.getComputedTiming().endTime !== Infinity) animation.finish();
      };
      const resumePrint = () => story.classList.add("motion");
      addEventListener("beforeprint", pausePrint);
      addEventListener("afterprint", resumePrint);
      cleanups.push(
        () => removeEventListener("beforeprint", pausePrint),
        () => removeEventListener("afterprint", resumePrint),
      );
    }

    const pin = story.querySelector<HTMLElement>(".pin");
    const stages = pin ? [...pin.querySelectorAll<HTMLElement>("[data-stage]")] : [];
    const steps = [...story.querySelectorAll<HTMLElement>("[data-step]")];
    const syncPin = () => {
      if (!pin || !steps.length) return;
      const viewport = innerHeight;
      const list = pin.getBoundingClientRect();
      const text = steps[0]!.getBoundingClientRect();
      // Beside the text, read at the list's centre; as a strip above it, mid-way down the space below.
      const strip = list.left < text.right && list.right > text.left;
      const line = strip ? list.bottom + (viewport - list.bottom) / 2 : list.top + list.height / 2;
      let best = 0;
      let bestDistance = Infinity;
      steps.forEach((step, index) => {
        const top = step.firstElementChild!.getBoundingClientRect().top;
        const bottom = step.lastElementChild!.getBoundingClientRect().bottom;
        const distance = Math.abs((top + bottom) / 2 - line);
        if (distance < bestDistance) {
          bestDistance = distance;
          best = index;
        }
      });
      const last = steps[steps.length - 1]!.firstElementChild!.getBoundingClientRect();
      pin.toggleAttribute("data-leaving", strip && last.top < list.bottom);
      stages.forEach((stage, index) => stage.toggleAttribute("data-active", index === best));
    };
    const syncProgress = () => {
      const scrollable = document.documentElement.scrollHeight - innerHeight;
      progress.current?.style.setProperty("transform", `scaleX(${scrollable > 0 ? scrollY / scrollable : 1})`);
    };
    let queued = false;
    const queue = () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        syncPin();
        syncProgress();
      });
    };
    listen("scroll", queue);
    listen("resize", queue);
    syncPin();
    syncProgress();
    return () => cleanups.forEach((cleanup) => cleanup());
  }, []);
};
