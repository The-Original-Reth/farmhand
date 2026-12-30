import { useLayoutEffect, useRef } from "react";

const ROW = "[data-row]";

// The keyboard in a list whose rows open something: Tab stops at the list once, at one row; the arrow keys, Home and End
// go from row to row, and Enter or Space opens it. Put what this returns on the list's box, and rowProps on each row.
// columns: how many rows stand side by side (then left and right move too).
export const rowProps = { "data-row": "", className: "fh-row", tabIndex: -1 };

export function useRowKeys(columns = 1) {
  const ref = useRef(null);
  const rows = () => [...(ref.current?.querySelectorAll(ROW) ?? [])];
  // the row Tab stops at is kept in the page itself, so moving along a long list doesn't draw it all again
  const stopAt = (row) => {
    for (const r of ref.current.querySelectorAll(`${ROW}[tabindex="0"]`)) if (r !== row) r.tabIndex = -1;
    row.tabIndex = 0;
  };
  // after a search or a sort that row may be gone: the first one takes over
  useLayoutEffect(() => {
    if (!ref.current || ref.current.querySelector(`${ROW}[tabindex="0"]`)) return;
    const first = ref.current.querySelector(ROW);
    if (first) first.tabIndex = 0;
  });

  const onFocus = (e) => {
    const row = e.target.closest(ROW);
    if (row && ref.current.contains(row)) stopAt(row);
  };
  const onKeyDown = (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const row = e.target.closest(ROW);
    if (!row || !ref.current.contains(row)) return;
    if (e.key === "Enter" || e.key === " ") {
      if (e.target !== row) return; // a button in the row does its own thing
      e.preventDefault();
      row.click();
      return;
    }
    const all = rows();
    const i = all.indexOf(row);
    const to = {
      ArrowDown: i + columns, ArrowUp: i - columns, Home: 0, End: all.length - 1,
      ...(columns > 1 && { ArrowRight: i + 1, ArrowLeft: i - 1 }),
    }[e.key];
    if (to === undefined) return;
    e.preventDefault(); // the page doesn't scroll by itself: the row is brought into view
    all[to]?.focus();
  };
  return { ref, onFocus, onKeyDown };
}
