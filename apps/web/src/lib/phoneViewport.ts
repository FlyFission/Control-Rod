import { type RefObject, useLayoutEffect } from "react";

/** Less than this is browser chrome sliding, not a keyboard. */
const KEYBOARD_PX = 120;

/**
 * Keeps a full-screen page inside the part of the phone's screen the on-screen keyboard leaves free.
 * iOS lays the keyboard over the page without resizing it, so CSS viewport units still count the
 * covered part. Publishes `--vv-height` and `--vv-top` on the element, and `data-keyboard` while the
 * keyboard is up. Pinch zoom also shrinks the visual viewport, and is left alone.
 */
export function usePhoneViewport(ref: RefObject<HTMLElement | null>, on: boolean): void {
  useLayoutEffect(() => {
    const el = ref.current;
    const view = window.visualViewport;
    if (!on || !el || !view) return;
    const set = () => {
      if (Math.abs(view.scale - 1) > 0.01) return;
      el.style.setProperty("--vv-height", `${view.height}px`);
      el.style.setProperty("--vv-top", `${view.offsetTop}px`);
      el.toggleAttribute("data-keyboard", document.documentElement.clientHeight - view.height > KEYBOARD_PX);
    };
    set();
    view.addEventListener("resize", set);
    view.addEventListener("scroll", set);
    return () => {
      view.removeEventListener("resize", set);
      view.removeEventListener("scroll", set);
      el.style.removeProperty("--vv-height");
      el.style.removeProperty("--vv-top");
      el.removeAttribute("data-keyboard");
    };
  }, [ref, on]);
}
