// Scratch paper for one exercise: draw with the mouse or trackpad, freehand or with straight
// lines, arrows, boxes and circles, and shade any area the lines close off. Nothing is saved by
// itself: each exercise keeps its own sheet while the app is open, and a reload gives you clean paper. "Save to answer" adds the drawing to
// the exercise's photos as a picture.

import { useEffect, useRef, useState, type PointerEvent } from "react";

type Point = [number, number];
export type Shape = "line" | "arrow" | "box" | "circle";
interface Stroke {
  points: Point[]; // a shape's two points: where the drag started and where it ended
  color: string;
  width: number;
  shape?: Shape; // none: a freehand line
}
/** One row of a shaded area: the pixels x0..x1 at height y. */
export type Run = [y: number, x0: number, x1: number];
/** A shaded area: what the lines closed off around the click when it was filled. */
interface Patch {
  runs: Run[];
  color: string;
}
export type Mark = Stroke | Patch;
const isPatch = (m: Mark): m is Patch => "runs" in m;
const isStroke = (m: Mark): m is Stroke => !isPatch(m);
type Tool = "pen" | Shape | "fill" | "eraser";
interface Sheet {
  steps: Mark[][]; // every state so far, for undo and redo
  at: number;
}

// (Kept when this file is edited while the app runs, so development doesn't wipe your paper.)
const sheets: Map<number, Sheet> = import.meta.hot?.data.sheets ?? new Map();
if (import.meta.hot) import.meta.hot.data.sheets = sheets;

const COLORS = [
  { name: "White", value: "#e6edf3" },
  { name: "Grey", value: "#8b98a8" },
  { name: "Red", value: "#fb7185" },
  { name: "Orange", value: "#fb923c" },
  { name: "Yellow", value: "#facc15" },
  { name: "Green", value: "#4ade80" },
  { name: "Teal", value: "#2dd4bf" },
  { name: "Blue", value: "#60a5fa" },
  { name: "Purple", value: "#a78bfa" },
  { name: "Pink", value: "#f472b6" },
];
const WIDTHS = [
  { name: "Thin", value: 2 },
  { name: "Thick", value: 5 },
];
const TOOLS: { id: Tool; name: string; hint?: string }[] = [
  { id: "pen", name: "Pen" },
  { id: "line", name: "Line", hint: "Drag for a straight line. Hold Shift for level, upright or 45°." },
  { id: "arrow", name: "Arrow", hint: "Drag from tail to tip. Hold Shift for level, upright or 45°." },
  { id: "box", name: "Box", hint: "Drag from corner to corner. Hold Shift for a square." },
  { id: "circle", name: "Circle", hint: "Drag from corner to corner. Hold Shift for a perfect circle." },
  { id: "fill", name: "Fill", hint: "Click inside any closed area (a grid square, a circle, where two circles overlap) to shade it in the chosen colour. Click it again to take the shading away." },
  { id: "eraser", name: "Eraser" },
];
const ERASER = 10; // radius in px
const PAPER = "#09090b";
const MARGIN = 24; // around a saved drawing
const SMALLEST = 3; // a shape dragged less far than this was a slip of the finger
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

const round = (n: number) => Math.round(n * 10) / 10;

/** Where a shape's drag ends with Shift held: lines turn in steps of 45°, boxes and circles get
 * equal sides. */
export function constrain(shape: Shape, [ax, ay]: Point, [bx, by]: Point): Point {
  const dx = bx - ax;
  const dy = by - ay;
  if (shape === "line" || shape === "arrow") {
    const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
    const length = Math.hypot(dx, dy);
    return [round(ax + Math.cos(angle) * length), round(ay + Math.sin(angle) * length)];
  }
  const side = Math.max(Math.abs(dx), Math.abs(dy));
  return [ax + (dx < 0 ? -side : side), ay + (dy < 0 ? -side : side)];
}

/** The two barbs of an arrow's head, as one line through its tip. */
function arrowHead([ax, ay]: Point, [bx, by]: Point, width: number): Point[] {
  const angle = Math.atan2(by - ay, bx - ax);
  const size = Math.min(8 + width * 2.5, Math.max(4, Math.hypot(bx - ax, by - ay) / 2));
  const barb = (turn: number): Point => [round(bx - size * Math.cos(angle + turn)), round(by - size * Math.sin(angle + turn))];
  return [barb(0.45), [bx, by], barb(-0.45)];
}

/** A shape as straight pieces: what the eraser tests against, and (all but the circle) what's drawn. */
function pieces({ shape, points: [a, b], width }: Stroke): Point[][] {
  if (shape === "line") return [[a, b]];
  if (shape === "arrow") return [[a, b], arrowHead(a, b, width)];
  if (shape === "box") return [[a, [b[0], a[1]], b, [a[0], b[1]], a]];
  const [cx, cy, rx, ry] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.abs(b[0] - a[0]) / 2, Math.abs(b[1] - a[1]) / 2];
  return [Array.from({ length: 49 }, (_, i): Point => [cx + rx * Math.cos((i / 48) * 2 * Math.PI), cy + ry * Math.sin((i / 48) * 2 * Math.PI)])];
}

/** The SVG path of a line, arrow, box or circle. */
export function shapePath(stroke: Stroke): string {
  const [a, b] = stroke.points;
  if (stroke.shape === "circle") {
    const [rx, ry] = [round(Math.abs(b[0] - a[0]) / 2), round(Math.abs(b[1] - a[1]) / 2)];
    const y = round((a[1] + b[1]) / 2);
    const [left, right] = [Math.min(a[0], b[0]), Math.max(a[0], b[0])];
    return `M ${left} ${y} A ${rx} ${ry} 0 1 0 ${right} ${y} A ${rx} ${ry} 0 1 0 ${left} ${y}`;
  }
  const d = pieces(stroke).map((line) => line.map(([x, y], i) => `${i ? "L" : "M"} ${x} ${y}`).join(" ")).join(" ");
  return stroke.shape === "box" ? `${d} Z` : d;
}

function distanceToSegment([px, py]: Point, [ax, ay]: Point, [bx, by]: Point): number {
  const dx = bx - ax;
  const dy = by - ay;
  const length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** The area around `seed` that the walls close off, row by row; null when the seed is on a wall
 * or the area runs out to the edge of the paper (nothing closes it off). `walls` has one entry per
 * pixel of a width × height paper, 1 where there's ink. */
export function flood(walls: Uint8Array, width: number, height: number, [sx, sy]: Point): Run[] | null {
  const open = (x: number, y: number) => !walls[y * width + x] && !seen[y * width + x];
  const seen = new Uint8Array(width * height);
  if (sx < 0 || sy < 0 || sx >= width || sy >= height || walls[sy * width + sx]) return null;
  const runs: Run[] = [];
  const todo: Point[] = [[sx, sy]];
  while (todo.length) {
    const [x, y] = todo.pop()!;
    if (!open(x, y)) continue;
    let [x0, x1] = [x, x];
    while (x0 > 0 && open(x0 - 1, y)) x0--;
    while (x1 < width - 1 && open(x1 + 1, y)) x1++;
    if (x0 === 0 || x1 === width - 1 || y === 0 || y === height - 1) return null;
    seen.fill(1, y * width + x0, y * width + x1 + 1);
    runs.push([y, x0, x1]);
    for (const ny of [y - 1, y + 1]) {
      for (let nx = x0; nx <= x1; nx++) {
        if (open(nx, ny) && (nx === x0 || !open(nx - 1, ny))) todo.push([nx, ny]);
      }
    }
  }
  return runs;
}

/** A shaded area's SVG path: each row a pixel bigger all round, so it tucks in under the lines. */
export function patchPath(runs: Run[]): string {
  return runs.map(([y, x0, x1]) => `M${x0 - 1} ${y - 1}h${x1 - x0 + 3}v3h${x0 - x1 - 3}z`).join("");
}

const inPatch = (patch: Patch, [px, py]: Point) => patch.runs.some(([y, x0, x1]) => y === Math.floor(py) && x0 <= px && px < x1 + 1);

/** Fill at `p`: takes the shading there away if it has this colour already, else shades the
 * closed area around `p` (`region` works it out; null if nothing closes it off), replacing any
 * shading there. Null when there's nothing to do. */
export function fillAt(marks: Mark[], p: Point, color: string, region: () => Run[] | null): Mark[] | null {
  const i = marks.findLastIndex((m) => isPatch(m) && inPatch(m, p));
  if (i >= 0 && marks[i].color === color) return marks.filter((_, at) => at !== i);
  const runs = region();
  if (runs) return [...marks.filter((_, at) => at !== i), { runs, color }];
  return i >= 0 ? marks.map((m, at) => (at === i ? { ...m, color } : m)) : null;
}

/** Does the eraser at `p` touch this line, or is its middle on this shaded area? */
export function touches(stroke: Mark, p: Point, radius = ERASER): boolean {
  if (isPatch(stroke)) return inPatch(stroke, p);
  const reach = radius + stroke.width / 2;
  // A shape is hit on its outline, so you can erase something drawn inside a box or circle.
  return (stroke.shape ? pieces(stroke) : [stroke.points]).some((pts) => {
    if (pts.length === 1) return Math.hypot(p[0] - pts[0][0], p[1] - pts[0][1]) <= reach;
    for (let i = 1; i < pts.length; i++) {
      if (distanceToSegment(p, pts[i - 1], pts[i]) <= reach) return true;
    }
    return false;
  });
}

const pathOf = (s: Stroke) => (s.shape ? shapePath(s) : strokePath(s.points));

/** Where there's ink on a width × height paper (for `flood`): the lines drawn a touch wider than
 * they look, so a fill can't seep through a thin slanted one. */
function inked(strokes: Stroke[], width: number, height: number): Uint8Array {
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [width, height];
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  [ctx.lineCap, ctx.lineJoin] = ["round", "round"];
  for (const s of strokes) {
    ctx.lineWidth = s.width + 1;
    ctx.stroke(new Path2D(pathOf(s)));
  }
  const pixels = ctx.getImageData(0, 0, width, height).data;
  return Uint8Array.from({ length: width * height }, (_, i) => (pixels[i * 4 + 3] > 40 ? 1 : 0));
}

/** The drawing as a standalone SVG picture, cut to what's drawn plus a margin. */
export function drawingSvg(marks: Mark[]): { svg: string; width: number; height: number } {
  const xs = marks.flatMap((m) => (isPatch(m) ? m.runs.flatMap((r) => [r[1], r[2]]) : m.points.map((p) => p[0])));
  const ys = marks.flatMap((m) => (isPatch(m) ? m.runs.map((r) => r[0]) : m.points.map((p) => p[1])));
  const [left, top] = [Math.floor(Math.min(...xs)) - MARGIN, Math.floor(Math.min(...ys)) - MARGIN];
  const [width, height] = [Math.ceil(Math.max(...xs)) + MARGIN - left, Math.ceil(Math.max(...ys)) + MARGIN - top];
  const patches = marks.filter(isPatch).map((m) => `<path d="${patchPath(m.runs)}" fill="${m.color}"/>`);
  const lines = marks
    .filter(isStroke)
    .map((s) => `<path d="${pathOf(s)}" stroke="${s.color}" stroke-width="${s.width}" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${left} ${top} ${width} ${height}">` +
    `<rect x="${left}" y="${top}" width="${width}" height="${height}" fill="${PAPER}"/>${[...patches, ...lines].join("")}</svg>`;
  return { svg, width, height };
}

/** The drawing as a PNG file, twice as sharp as on screen. */
async function drawingFile(marks: Mark[]): Promise<File> {
  const { svg, width, height } = drawingSvg(marks);
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [width * 2, height * 2];
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
  if (!blob) throw new Error("Couldn't turn the drawing into a picture.");
  return new File([blob], "drawing.png", { type: "image/png" });
}

// The Scratch page's paper is kept in this browser until you clear it: only the drawing as it is
// now, not its undo history. (Storage may be unavailable: then it lasts while the app is open.)
function storedSheet(key: string): Sheet | null {
  try {
    const marks = JSON.parse(localStorage.getItem(key) ?? "null") as Mark[] | null;
    return Array.isArray(marks) ? { steps: [marks], at: 0 } : null;
  } catch {
    return null;
  }
}
function storeSheet(key: string, sheet: Sheet) {
  try {
    const marks = sheet.steps[sheet.at];
    if (marks.length) localStorage.setItem(key, JSON.stringify(marks));
    else localStorage.removeItem(key);
  } catch {
    // not kept, that's all
  }
}

interface Props {
  exerciseId?: number; // an exercise's paper, kept while the app is open
  storageKey?: string; // or paper kept in this browser under this key (the Scratch page)
  onSave?: (picture: File) => Promise<void>; // adds a picture of the drawing to the exercise's answer
  onChange?: (marks: Mark[]) => void; // the paper as it is now (also once at the start)
}

export function ScratchPad({ exerciseId = 0, storageKey, onSave, onChange }: Props) {
  const [sheet, setSheet] = useState<Sheet>(
    () => (storageKey ? storedSheet(storageKey) : sheets.get(exerciseId)) ?? { steps: [[]], at: 0 },
  );
  const [tool, setTool] = useState<Tool>("pen");
  const [color, setColor] = useState(COLORS[0].value);
  const [width, setWidth] = useState(WIDTHS[0].value);
  const [live, setLive] = useState<Stroke | null>(null); // the line being drawn
  const [erasing, setErasing] = useState<Mark[] | null>(null); // what's left while the eraser is down
  const [note, setNote] = useState<string | null>(null); // why a fill did nothing
  const [pointer, setPointer] = useState<Point | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const save = async () => {
    if (!onSave) return;
    setSaving(true);
    setSaveError(null);
    try {
      await onSave(await drawingFile(marks));
    } catch (e) {
      setSaveError(`Couldn't save the drawing: ${(e as Error).message}`);
      setSaving(false); // (on success the Photos tab opens and this pad is put away)
    }
  };

  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  useEffect(() => {
    if (storageKey) storeSheet(storageKey, sheet);
    else sheets.set(exerciseId, sheet);
    onChangeRef.current?.(sheet.steps[sheet.at]);
  }, [exerciseId, storageKey, sheet]);

  const marks = sheet.steps[sheet.at];
  const shown = erasing ?? marks;
  const canUndo = sheet.at > 0;
  const canRedo = sheet.at < sheet.steps.length - 1;

  const commit = (next: Mark[]) => setSheet((s) => ({ steps: [...s.steps.slice(0, s.at + 1), next], at: s.at + 1 }));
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
    return [round(e.clientX - box.left), round(e.clientY - box.top)];
  };

  const onDown = (e: PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = at(e);
    setNote(null);
    if (tool === "eraser") setErasing(marks.filter((m) => !touches(m, p)));
    else if (tool === "fill") {
      const box = e.currentTarget.getBoundingClientRect();
      const [w, h] = [Math.ceil(box.width), Math.ceil(box.height)];
      const filled = fillAt(marks, p, color, () => flood(inked(marks.filter(isStroke), w, h), w, h, [Math.floor(p[0]), Math.floor(p[1])]));
      if (filled) commit(filled);
      else setNote("Nothing closes that area off, so there's nothing to fill: the lines around it need to meet.");
    } else if (tool === "pen") setLive({ points: [p], color, width });
    else setLive({ points: [p, p], color, width, shape: tool });
  };
  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const p = at(e);
    if (tool === "eraser") setPointer(p);
    if (live?.shape) {
      const { shape } = live;
      setLive((l) => (l ? { ...l, points: [l.points[0], e.shiftKey ? constrain(shape, l.points[0], p) : p] } : l));
    } else if (live) {
      // The trackpad reports more points than React gets events for: take them all.
      const events = e.nativeEvent.getCoalescedEvents?.() ?? [];
      const points = events.length ? events.map((c) => at(c as unknown as PointerEvent)) : [p];
      setLive((l) => (l ? { ...l, points: [...l.points, ...points] } : l));
    } else if (erasing) {
      setErasing((left) => left && left.filter((s) => !touches(s, p)));
    }
  };
  const onUp = () => {
    const slip = live?.shape && Math.hypot(live.points[1][0] - live.points[0][0], live.points[1][1] - live.points[0][1]) < SMALLEST;
    if (live && !slip) commit([...marks, live]);
    else if (erasing && erasing.length !== marks.length) commit(erasing);
    setLive(null);
    setErasing(null);
  };

  const lowest = Math.max(0, ...shown.flatMap((m) => (isPatch(m) ? m.runs.map((r) => r[0]) : m.points.map((p) => p[1]))), ...(live?.points.map((p) => p[1]) ?? []));
  const hint = TOOLS.find((t) => t.id === tool)?.hint;
  const quiet = "rounded-md px-2 py-1.5 text-sm text-zinc-500 disabled:opacity-30 hover:text-white";
  const chosen = "rounded-md px-2 py-1.5 text-sm font-medium bg-zinc-800 text-white";

  return (
    <div className="flex flex-1 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-1">
        {TOOLS.map((t) => (
          <button key={t.id} onClick={() => (setTool(t.id), setNote(null))} aria-pressed={tool === t.id} title={t.hint} className={tool === t.id ? chosen : quiet}>
            {t.name}
          </button>
        ))}
        <span className="mx-1 flex items-center gap-1">
          {COLORS.map((c) => (
            <button
              key={c.value}
              aria-label={c.name}
              aria-pressed={tool !== "eraser" && color === c.value}
              onClick={() => {
                setColor(c.value);
                if (tool === "eraser") setTool("pen");
              }}
              className="hover:scale-115"
              style={{
                width: 20,
                height: 20,
                borderRadius: 999,
                background: c.value,
                boxShadow: tool !== "eraser" && color === c.value ? `0 0 0 2px #0b0e13, 0 0 0 4px ${c.value}` : undefined,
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
              if (tool === "eraser") setTool("pen");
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
        <button onClick={() => commit([])} disabled={!marks.length} className={quiet}>
          Clear
        </button>
        {onSave && (
          <button
            onClick={() => void save()}
            disabled={!marks.length || saving}
            title="Add a picture of this drawing to the exercise's photos"
            className="rounded-md border px-2.5 py-1.5 text-sm font-medium disabled:opacity-30 border-zinc-700 hover:bg-zinc-800"
          >
            {saving ? "Saving…" : "Save to answer"}
          </button>
        )}
      </div>
      {saveError && <p className="text-sm text-rose-600">{saveError}</p>}

      {/* The inner box scrolls; the paper is at least as tall as the box and grows as you draw down. */}
      <div className="relative flex-1 overflow-hidden rounded-lg border border-zinc-800" style={{ minHeight: "24rem" }}>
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
              cursor: tool === "eraser" ? "none" : "crosshair",
              userSelect: "none",
            }}
          >
            <defs>
              <pattern id="scratch-dots" width="24" height="24" patternUnits="userSpaceOnUse">
                <circle cx="12" cy="12" r="1" fill="#1e2632" />
              </pattern>
            </defs>
            <rect width="100%" height="100%" fill="url(#scratch-dots)" />
            {/* Shading is solid and goes under all the lines, so it never hides one. */}
            {shown.filter(isPatch).map((m, i) => (
              <path key={i} d={patchPath(m.runs)} fill={m.color} />
            ))}
            {[...shown.filter(isStroke), ...(live ? [live] : [])].map((s, i) => (
              <path key={i} d={pathOf(s)} stroke={s.color} strokeWidth={s.width} strokeLinecap="round" strokeLinejoin="round" fill="none" />
            ))}
            {tool === "eraser" && pointer && <circle cx={pointer[0]} cy={pointer[1]} r={ERASER} fill="none" stroke="#9fb0c0" />}
          </svg>
        </div>
      </div>
      <p className="text-xs text-zinc-500">
        {onSave
          ? "Scratch paper: not part of your answer until you press “Save to answer”, which adds it to Photos as a picture. "
          : null}
        {note ? <span className="text-amber-300">{note}</span> : hint}
      </p>
    </div>
  );
}
