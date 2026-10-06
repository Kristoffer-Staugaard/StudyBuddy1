// A row that scrolls sideways without a scrollbar: the edges fade out where there's more, with
// small ‹ › buttons there, and the mouse wheel scrolls it too.

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

const FADE = 40; // px

export function ScrollRow({ children, className = "", label, role }: { children: ReactNode; className?: string; label: string; role?: string }) {
  const row = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ left: false, right: false });

  const measure = useCallback(() => {
    const el = row.current;
    if (!el) return;
    setMore({ left: el.scrollLeft > 1, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 1 });
  }, []);

  useEffect(() => {
    const el = row.current!;
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    for (const child of el.children) observer.observe(child);
    // A vertical wheel scrolls the row sideways (it has nothing to scroll vertically).
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && el.scrollWidth > el.clientWidth) {
        e.preventDefault();
        el.scrollLeft += e.deltaY;
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      observer.disconnect();
      el.removeEventListener("wheel", onWheel);
    };
  }, [measure, children]);

  const page = (direction: 1 | -1) => row.current?.scrollBy({ left: direction * row.current.clientWidth * 0.7, behavior: "smooth" });
  const mask = `linear-gradient(to right, ${more.left ? "transparent" : "black"}, black ${FADE}px, black calc(100% - ${FADE}px), ${more.right ? "transparent" : "black"})`;

  return (
    <div className="relative min-w-0 flex-1">
      <div
        ref={row}
        onScroll={measure}
        role={role}
        aria-label={label}
        className={`no-scrollbar flex overflow-x-auto ${className}`}
        style={{ maskImage: mask, WebkitMaskImage: mask }}
      >
        {children}
      </div>
      {more.left && <Arrow side="left" onClick={() => page(-1)} />}
      {more.right && <Arrow side="right" onClick={() => page(1)} />}
    </div>
  );
}

function Arrow({ side, onClick }: { side: "left" | "right"; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      tabIndex={-1} // the row's own items are reachable with the keyboard; this is for the mouse
      aria-hidden="true"
      className={`absolute top-1/2 ${side === "left" ? "left-0" : "right-0"} flex size-6 -translate-y-1/2 items-center justify-center rounded-full border border-zinc-700 bg-zinc-900 text-zinc-300 shadow-md hover:border-zinc-500 hover:text-white`}
    >
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
        <path d={side === "left" ? "M15 6l-6 6 6 6" : "M9 6l6 6-6 6"} />
      </svg>
    </button>
  );
}
