import { type RefObject, useEffect } from "react";

/**
 * The one way a drop-down opened from a <details> closes (owner, 2026-12-05: "I can't close things
 * out"). Before this, each drop-down closed only when focus moved elsewhere, so a click on blank page
 * left it hanging open. Now every one closes the same three ways:
 *
 * - a click or tap anywhere outside it,
 * - Esc (focus goes back to its button, so the keyboard keeps its place),
 * - Tab moving focus out of it,
 * - moving to another page (the shell closes every open one: see closeAllPopovers).
 *
 * A dialog or the command palette opened from inside keeps it open: that click belongs to them.
 */
export function usePopover(ref: RefObject<HTMLDetailsElement | null>): void {
  useEffect(() => {
    ref.current?.setAttribute("data-popover", "");
    const onDown = (e: PointerEvent) => {
      const el = ref.current;
      if (!el?.open || !(e.target instanceof Node) || el.contains(e.target)) return;
      if (document.querySelector("dialog[open], .palette")) return;
      el.open = false;
    };
    const onKey = (e: KeyboardEvent) => {
      const el = ref.current;
      if (e.key !== "Escape" || e.defaultPrevented || !el?.open) return;
      // Only the drop-down the person is in, or one left open with focus on the page itself.
      const at = document.activeElement;
      if (at && at !== document.body && !el.contains(at)) return;
      e.preventDefault();
      el.open = false;
      el.querySelector<HTMLElement>("summary")?.focus();
    };
    const onFocusOut = (e: FocusEvent) => {
      const el = ref.current;
      if (el?.open && e.relatedTarget instanceof Node && !el.contains(e.relatedTarget)) el.open = false;
    };
    const el = ref.current;
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    el?.addEventListener("focusout", onFocusOut);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
      el?.removeEventListener("focusout", onFocusOut);
    };
  }, [ref]);
}

/** Closes every open drop-down. The shell calls it when the page changes. */
export function closeAllPopovers(): void {
  for (const d of document.querySelectorAll<HTMLDetailsElement>("details[data-popover][open]")) d.open = false;
}
