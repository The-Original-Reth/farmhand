import { useEffect, useRef, useState } from "react";

// The open dialogs, the one on top last: only that one answers the keyboard
const open = [];

const FOCUSABLE = "a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex='-1'])";
const focusableIn = (box) => [...box.querySelectorAll(FOCUSABLE)].filter((el) => el.tabIndex >= 0 && el.getClientRects().length > 0);

// What makes a box over the page a dialog for the keyboard: give the returned ref to it, with tabIndex={-1}. The focus
// goes into it when it opens (unless something in it took it, with autoFocus), Tab stays inside it, Esc calls onEscape
// (null: Esc does nothing), and the focus goes back where it was when it closes. A box inside that has its own use for
// Esc (a name being typed, a search) says so with preventDefault, and the dialog stays.
export function useDialog(onEscape) {
  const ref = useRef(null);
  const [before] = useState(() => document.activeElement); // while drawing: an autoFocus inside comes before the effects
  const escape = useRef(onEscape);
  escape.current = onEscape;

  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    const me = {};
    open.push(me);
    // (not while the sign-in page covers everything, access/AccessGate.jsx: the keyboard is that page's then)
    const onTop = () => open[open.length - 1] === me && box.getClientRects().length > 0;
    if (!box.contains(document.activeElement)) box.focus({ preventScroll: true });

    const onKey = (e) => {
      if (!onTop() || e.defaultPrevented || e.isComposing) return;
      if (e.key === "Escape") {
        if (!escape.current) return;
        e.preventDefault();
        escape.current();
      } else if (e.key === "Tab") {
        const items = focusableIn(box);
        const at = document.activeElement;
        const inside = box.contains(at) && at !== box;
        const [first, last] = [items[0], items[items.length - 1]];
        if (!first) e.preventDefault();
        else if (e.shiftKey ? !inside || at === first : !inside || at === last) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
        }
      }
    };
    // the focus put behind the dialog some other way comes back into it
    const onFocus = (e) => {
      if (onTop() && e.target instanceof Element && !box.contains(e.target)) box.focus({ preventScroll: true });
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("focusin", onFocus);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("focusin", onFocus);
      open.splice(open.indexOf(me), 1);
      if (!box.isConnected && before?.isConnected) before.focus?.({ preventScroll: true });
    };
  }, [before]);
  return ref;
}
