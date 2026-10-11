// Scratch paper for one exercise: draw with the mouse or trackpad. Nothing is saved. Each
// exercise keeps its own sheet while the app is open; a reload gives you clean paper.

import { useEffect, useRef, useState, type PointerEvent } from "react";

type Point = [number, number];
interface Stroke {
  points: Point[];
  color: string;
  width: number;
}
interface Sheet {
  steps: Stroke[][]; // every state so far, for undo and redo
  at: number;
}

const sheets = new Map<number, Sheet>();

const COLORS = [
  { name: "White", value: "#e6edf3" },
  { name: "Blue", value: "#60a5fa" },
  { name: "Green", value: "#4ade80" },
  { name: "Red", value: "#fb7185" },
];
const WIDTHS = [
  { name: "Thin", value: 2 },
  { name: "Thick", value: 5 },
];
const ERASER = 10; // radius in px
const ROOM_BELOW = 400; // the paper always continues this far past the lowest line

/** A smooth line through the points: curves between the midpoints of neighbours. */
export function strokePath(points: Point[]): string {
  const [first, ...rest] = points;
  if (!rest.length) return `M ${first[0]} ${first[1]} l 0.01 0`; // a dot
  let d = `M ${first[0]} ${first[1]}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i];
    const [nx, ny] = points[i + 1];
    d += ` Q ${x} ${y} ${(x + nx) / 2} ${(y + ny) / 2}`;
  }
  const last = points[points.length - 1];
  return `${d} L ${last[0]} ${last[1]}`;
}

function distanceToSegment([px, py]: Point, [ax, ay]: Point, [bx, by]: Point): number {
  const dx = bx - ax;
  const dy = by - ay;
  const length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Does the eraser at `p` touch this stroke? */
export function touches(stroke: Stroke, p: Point, radius = ERASER): boolean {
  const reach = radius + stroke.width / 2;
  const pts = stroke.points;
  if (pts.length === 1) return Math.hypot(p[0] - pts[0][0], p[1] - pts[0][1]) <= reach;
  for (let i = 1; i < pts.length; i++) {
    if (distanceToSegment(p, pts[i - 1], pts[i]) <= reach) return true;
  }
  return false;
}

export function ScratchPad({ exerciseId }: { exerciseId: number }) {
  const [sheet, setSheet] = useState<Sheet>(() => sheets.get(exerciseId) ?? { steps: [[]], at: 0 });
  const [tool, setTool] = useState<"pen" | "eraser">("pen");
  const [color, setColor] = useState(COLORS[0].value);
  const [width, setWidth] = useState(WIDTHS[0].value);
  const [live, setLive] = useState<Stroke | null>(null); // the line being drawn
  const [erasing, setErasing] = useState<Stroke[] | null>(null); // what's left while the eraser is down
  const [pointer, setPointer] = useState<Point | null>(null);
  const svg = useRef<SVGSVGElement>(null);

  useEffect(() => {
    sheets.set(exerciseId, sheet);
  }, [exerciseId, sheet]);

  const strokes = sheet.steps[sheet.at];
  const shown = erasing ?? strokes;
  const canUndo = sheet.at > 0;
  const canRedo = sheet.at < sheet.steps.length - 1;

  const commit = (next: Stroke[]) => setSheet((s) => ({ steps: [...s.steps.slice(0, s.at + 1), next], at: s.at + 1 }));
  const undo = () => setSheet((s) => (s.at > 0 ? { ...s, at: s.at - 1 } : s));
  const redo = () => setSheet((s) => (s.at < s.steps.length - 1 ? { ...s, at: s.at + 1 } : s));

  // ⌘Z and ⇧⌘Z, unless you're typing somewhere (an answer box has its own undo).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "z") return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, [contenteditable='true'], math-field")) return;
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const at = (e: PointerEvent): Point => {
    const box = svg.current!.getBoundingClientRect();
    return [Math.round((e.clientX - box.left) * 10) / 10, Math.round((e.clientY - box.top) * 10) / 10];
  };

  const onDown = (e: PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = at(e);
    if (tool === "pen") setLive({ points: [p], color, width });
    else setErasing(strokes.filter((s) => !touches(s, p)));
  };
  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const p = at(e);
    if (tool === "eraser") setPointer(p);
    if (live) {
      // The trackpad reports more points than React gets events for: take them all.
      const events = e.nativeEvent.getCoalescedEvents?.() ?? [];
      const points = events.length ? events.map((c) => at(c as unknown as PointerEvent)) : [p];
      setLive((l) => (l ? { ...l, points: [...l.points, ...points] } : l));
    } else if (erasing) {
      setErasing((left) => left && left.filter((s) => !touches(s, p)));
    }
  };
  const onUp = () => {
    if (live) commit([...strokes, live]);
    else if (erasing && erasing.length !== strokes.length) commit(erasing);
    setLive(null);
    setErasing(null);
  };

  const lowest = Math.max(0, ...shown.flatMap((s) => s.points.map((p) => p[1])), ...(live?.points.map((p) => p[1]) ?? []));
  const quiet = "rounded-md px-2 py-1.5 text-sm text-zinc-500 hover:text-zinc-900 disabled:opacity-30 dark:hover:text-white";
  const chosen = "rounded-md bg-zinc-200 px-2 py-1.5 text-sm font-medium text-zinc-900 dark:bg-zinc-800 dark:text-white";

  return (
    <div className="flex flex-1 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-1">
        <button onClick={() => setTool("pen")} aria-pressed={tool === "pen"} className={tool === "pen" ? chosen : quiet}>
          Pen
        </button>
        <button onClick={() => setTool("eraser")} aria-pressed={tool === "eraser"} className={tool === "eraser" ? chosen : quiet}>
          Eraser
        </button>
        <span className="mx-1 flex items-center gap-1">
          {COLORS.map((c) => (
            <button
              key={c.value}
              aria-label={c.name}
              aria-pressed={tool === "pen" && color === c.value}
              onClick={() => {
                setColor(c.value);
                setTool("pen");
              }}
              style={{
                width: 20,
                height: 20,
                borderRadius: 999,
                background: c.value,
                boxShadow: tool === "pen" && color === c.value ? `0 0 0 2px #0b0e13, 0 0 0 4px ${c.value}` : undefined,
              }}
            />
          ))}
        </span>
        {WIDTHS.map((w) => (
          <button
            key={w.value}
            aria-pressed={width === w.value}
            onClick={() => {
              setWidth(w.value);
              setTool("pen");
            }}
            className={width === w.value ? chosen : quiet}
          >
            {w.name}
          </button>
        ))}
        <span className="flex-1" />
        <button onClick={undo} disabled={!canUndo} className={quiet}>
          Undo
        </button>
        <button onClick={redo} disabled={!canRedo} className={quiet}>
          Redo
        </button>
        <button onClick={() => commit([])} disabled={!strokes.length} className={quiet}>
          Clear
        </button>
      </div>

      {/* The inner box scrolls; the paper is at least as tall as the box and grows as you draw down. */}
      <div className="relative flex-1 overflow-hidden rounded-lg border border-zinc-200 dark:border-zinc-800" style={{ minHeight: "24rem" }}>
        <div className="absolute inset-0 overflow-y-auto bg-zinc-950">
          <svg
            ref={svg}
            role="img"
            aria-label="Scratch paper"
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
            onPointerLeave={() => setPointer(null)}
            style={{
              display: "block",
              width: "100%",
              minHeight: "100%",
              height: lowest + ROOM_BELOW,
              cursor: tool === "pen" ? "crosshair" : "none",
              userSelect: "none",
            }}
          >
            <defs>
              <pattern id="scratch-dots" width="24" height="24" patternUnits="userSpaceOnUse">
                <circle cx="12" cy="12" r="1" fill="#1e2632" />
              </pattern>
            </defs>
            <rect width="100%" height="100%" fill="url(#scratch-dots)" />
            {[...shown, ...(live ? [live] : [])].map((s, i) => (
              <path key={i} d={strokePath(s.points)} stroke={s.color} strokeWidth={s.width} strokeLinecap="round" strokeLinejoin="round" fill="none" />
            ))}
            {tool === "eraser" && pointer && <circle cx={pointer[0]} cy={pointer[1]} r={ERASER} fill="none" stroke="#9fb0c0" />}
          </svg>
        </div>
      </div>
      <p className="text-xs text-zinc-500">Scratch paper: not saved, and not part of your answer.</p>
    </div>
  );
}
