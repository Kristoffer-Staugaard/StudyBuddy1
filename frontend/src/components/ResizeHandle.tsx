import { useCallback, useState, type KeyboardEvent, type PointerEvent } from "react";

/** A number kept in localStorage (a column's width), falling back to `initial`. */
export function useStoredNumber(key: string, initial: number) {
  const [value, setValue] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(key));
      return localStorage.getItem(key) !== null && Number.isFinite(saved) ? saved : initial;
    } catch {
      return initial;
    }
  });
  const set = useCallback(
    (v: number) => {
      setValue(v);
      try {
        localStorage.setItem(key, String(v));
      } catch {
        // private window: the width just isn't remembered
      }
    },
    [key],
  );
  return [value, set] as const;
}

/** A vertical bar between two columns that you drag to resize them. `onMove` gets the pointer's x
 * while dragging; arrow keys nudge by `onStep`; a double-click resets. Only on wide screens. */
export function ResizeHandle(props: {
  label: string;
  onMove: (clientX: number) => void;
  onStep: (direction: -1 | 1) => void;
  onReset: () => void;
  onDragging?: (dragging: boolean) => void;
  danger?: boolean; // letting go now does something more than resize (folds a side away)
  className?: string;
}) {
  const [dragging, setDragging] = useState(false);
  const toggle = (on: boolean) => {
    setDragging(on);
    props.onDragging?.(on);
    // While dragging, the cursor stays a resize arrow and the page's text doesn't get selected.
    document.body.style.cursor = on ? "col-resize" : "";
    document.body.style.userSelect = on ? "none" : "";
  };
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId); // keeps the drag going over the PDF and editors
    toggle(true);
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (dragging) props.onMove(e.clientX);
  };
  const up = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    e.currentTarget.releasePointerCapture(e.pointerId);
    toggle(false);
  };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      props.onStep(e.key === "ArrowLeft" ? -1 : 1);
    }
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={props.label}
      title="Drag to resize · double-click to reset"
      tabIndex={0}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onDoubleClick={props.onReset}
      onKeyDown={key}
      className={`group hidden w-3 shrink-0 cursor-col-resize touch-none justify-center outline-none lg:flex ${props.className ?? ""}`}
    >
      <div
        className={`h-full transition-colors ${
          props.danger
            ? "w-0.5 bg-rose-500"
            : dragging
              ? "w-0.5 bg-sky-500"
              : "w-px bg-zinc-800 group-hover:w-0.5 group-hover:bg-sky-500 group-focus-visible:w-0.5 group-focus-visible:bg-sky-500"
        }`}
      />
    </div>
  );
}
