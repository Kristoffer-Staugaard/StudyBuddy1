// "From the book": a sheet exercise that only points at the textbook ("Section 1.1: Exercise 13
// a, c, e, g"), shown cut out of the book's page, so the math looks exactly as printed. Where it
// couldn't be cut out (or the cut-out is wrong), your own screenshot of it is shown instead.

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router";

import { api, type BookExercise } from "../api";
import { useConfirm } from "../components/Confirm";
import { isImage } from "./PhotosPanel";

const RENDER_SCALE = 2.5; // the backend renders book pages at 2.5× (PDF points → pixels)
const SHOW_SCALE = 1.4; // shown a bit larger than the printed page: easier to read on screen
const HIDDEN_KEY = "studybuddy:book-panel-hidden";

export function bookQuery(exerciseId: number) {
  return {
    queryKey: ["book-exercise", exerciseId],
    queryFn: () => api.exerciseInBook(exerciseId),
    staleTime: Infinity, // only changes when the label does, which invalidates the sheet anyway
  };
}

/** The box above the answer in the workspace. Renders nothing for exercises not from the book. */
export function BookPanel({ exerciseId, slug }: { exerciseId: number; slug: string }) {
  const { data: book } = useQuery(bookQuery(exerciseId));
  const [hidden, setHidden] = useState(() => {
    try {
      return localStorage.getItem(HIDDEN_KEY) === "1";
    } catch {
      return false;
    }
  });
  const toggle = () => {
    setHidden(!hidden);
    try {
      localStorage.setItem(HIDDEN_KEY, hidden ? "0" : "1");
    } catch {
      // private mode: just don't remember
    }
  };

  if (!book?.applies) return null;
  return (
    <section className="rounded-xl border border-zinc-800 bg-zinc-900">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-sm">
        <span className="font-medium">From the book</span>
        <span className="min-w-0 flex-1 truncate text-zinc-500">{heading(book)}</span>
        {book.page && book.material_id && (
          <Link to={`/s/${slug}/m/${book.material_id}#page=${book.page}`} className="text-zinc-500 hover:text-white">
            Open in book →
          </Link>
        )}
        {book.found && (book.images.length > 0 || book.own_images.length > 0) && (
          <button onClick={toggle} className="text-zinc-500 hover:text-white">
            {hidden ? "Show" : "Hide"}
          </button>
        )}
      </header>
      {!hidden && <BookBody key={exerciseId} book={book} exerciseId={exerciseId} />}
    </section>
  );
}

/** The exercise cut out of the book, filling the workspace's left side. */
export function BookView({ exerciseId, slug }: { exerciseId: number; slug: string }) {
  const { data: book } = useQuery(bookQuery(exerciseId));
  if (!book) return <p className="p-3 text-sm text-zinc-500">Finding it in the book…</p>;
  if (!book.applies) return null;
  return (
    <div className="space-y-3 p-2">
      <p className="text-sm text-zinc-400">
        {heading(book)}
        {book.page && book.material_id && (
          <>
            {" · "}
            <Link to={`/s/${slug}/m/${book.material_id}#page=${book.page}`} className="text-zinc-300 hover:text-white">
              Open the page ↗
            </Link>
          </>
        )}
      </p>
      <BookBody key={exerciseId} book={book} exerciseId={exerciseId} bare />
    </div>
  );
}

function BookBody({ book, exerciseId, bare = false }: { book: BookExercise; exerciseId: number; bare?: boolean }) {
  const frame = bare ? "" : "border-t px-4 py-3 border-zinc-800";
  const [replacing, setReplacing] = useState(false);
  const own = book.own_images;
  const cut = book.found && book.images.length > 0;
  return (
    <div className={`space-y-2 ${frame}`}>
      {book.found && (book.parts || book.starred || book.note) && (
        <p className="flex flex-wrap gap-x-3 gap-y-1 text-sm">
          {book.parts && <span className="font-medium">Do parts {[...book.parts].join(", ")}</span>}
          {book.starred && <span className="text-amber-400">Marked difficult in the book</span>}
          {book.note && <span className="text-zinc-500">{book.note}</span>}
        </p>
      )}
      {own.length > 0 ? (
        <OwnScreenshots book={book} exerciseId={exerciseId} />
      ) : cut ? (
        <>
          {/* White behind the page, also in dark mode: it's a picture of a printed page. */}
          <div className="w-fit max-w-full space-y-1 overflow-x-auto rounded-lg bg-white p-2">
            {book.images.map((src, i) => (
              <img
                key={src}
                src={src}
                alt={i === 0 ? `Exercise ${book.number} from ${book.book_title}` : `Exercise ${book.number}, continued`}
                className="block h-auto max-w-full"
                onLoad={(e) => {
                  const img = e.currentTarget;
                  img.style.width = `${(img.naturalWidth / RENDER_SCALE) * SHOW_SCALE}px`;
                }}
              />
            ))}
          </div>
          {replacing ? (
            <ScreenshotDrop exerciseId={exerciseId} title="Your own screenshot of the exercise" onCancel={() => setReplacing(false)} />
          ) : (
            <button onClick={() => setReplacing(true)} className="text-xs text-zinc-500 hover:text-white">
              Wrong or cut off? Use your own screenshot
            </button>
          )}
        </>
      ) : (
        <>
          <p className="text-sm text-zinc-500">
            {book.found ? `Found on page ${book.page}, but couldn't cut it out.` : book.message}
          </p>
          <ScreenshotDrop exerciseId={exerciseId} title="Add a screenshot of the exercise" />
        </>
      )}
    </div>
  );
}

/** Your own screenshots, shown instead of the book's cut-out. */
function OwnScreenshots({ book, exerciseId }: { book: BookExercise; exerciseId: number }) {
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const remove = async (id: number) => {
    const back = book.found && book.images.length > 0 ? " The book's cut-out shows again when none are left." : "";
    if (!(await confirm(`Remove this screenshot?${back}`, { action: "Remove", danger: true }))) return;
    try {
      queryClient.setQueryData(bookQuery(exerciseId).queryKey, await api.removeBookScreenshot(id));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <div className="space-y-2">
      <div className="w-fit max-w-full space-y-1 overflow-x-auto rounded-lg bg-white p-2">
        {book.own_images.map((shot, i) => (
          <figure key={shot.id} className="group relative">
            <img
              src={shot.url}
              alt={i === 0 ? `Your screenshot of exercise ${book.number}` : `Your screenshot of exercise ${book.number}, continued`}
              className="block h-auto max-w-full"
              // Screenshots are usually taken on a Retina screen: half their pixels is the size they were seen at.
              style={{ width: `${Math.max(shot.width / 2, Math.min(shot.width, 480))}px` }}
            />
            <button
              onClick={() => remove(shot.id)}
              className="absolute top-1 right-1 rounded-md bg-zinc-900/70 px-2 py-0.5 text-xs text-white opacity-0 group-hover:opacity-100 focus:opacity-100"
            >
              Remove
            </button>
          </figure>
        ))}
      </div>
      <p className="flex flex-wrap gap-x-3 text-xs text-zinc-500">
        <span>Your screenshot{book.own_images.length > 1 ? "s" : ""}</span>
        {book.own_images.length < MAX_OWN && !adding && (
          <button onClick={() => setAdding(true)} className="hover:text-white">
            Add another
          </button>
        )}
      </p>
      {error && <p className="text-sm text-rose-600">{error}</p>}
      {adding && <ScreenshotDrop exerciseId={exerciseId} title="Add the next part of the exercise" onCancel={() => setAdding(false)} />}
    </div>
  );
}

const MAX_OWN = 4; // as the backend allows

/** Paste (click it first, then ⌘V), drop, or choose a screenshot of the exercise. */
function ScreenshotDrop({ exerciseId, title, onCancel }: { exerciseId: number; title: string; onCancel?: () => void }) {
  const queryClient = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [over, setOver] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const upload = async (files: File[]) => {
    const images = files.filter(isImage);
    if (!images.length) return setError("That isn't an image.");
    setUploading(true);
    setError(null);
    try {
      for (const file of images) {
        queryClient.setQueryData(bookQuery(exerciseId).queryKey, await api.addBookScreenshot(exerciseId, file));
      }
      onCancel?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUploading(false);
    }
  };

  return (
    <div
      tabIndex={0}
      aria-label={`${title}: paste, drop, or choose an image`}
      onPaste={(e) => {
        const files = Array.from(e.clipboardData.files);
        if (!files.length) return;
        e.preventDefault(); // not a photo of your answer
        void upload(files);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation(); // not the PDF upload, not a photo of your answer
        setOver(false);
        void upload(Array.from(e.dataTransfer.files));
      }}
      className={`group flex flex-col items-center gap-1 rounded-xl border-2 border-dashed px-4 py-6 text-center text-sm text-zinc-500 outline-none focus:border-sky-500 focus:text-zinc-300 ${
        over ? "border-sky-500 text-zinc-300" : "border-zinc-700"
      }`}
    >
      <span className="font-medium">{uploading ? "Uploading…" : title}</span>
      <span className="text-xs">
        <span className="group-focus:hidden">Click here and paste it (⌘V), drop it here, or </span>
        <span className="hidden group-focus:inline">Ready: paste it now (⌘V), or </span>
        <button type="button" onClick={() => input.current?.click()} className="underline hover:text-white">
          choose a file
        </button>
        .
      </span>
      {onCancel && (
        <button type="button" onClick={onCancel} className="text-xs hover:text-white">
          Cancel
        </button>
      )}
      {error && <span className="text-sm text-rose-600">{error}</span>}
      <input
        ref={input}
        type="file"
        accept="image/*,.heic,.heif"
        multiple
        hidden
        onChange={(e) => {
          void upload(Array.from(e.target.files ?? []));
          e.target.value = "";
        }}
      />
    </div>
  );
}

function heading(book: BookExercise): string {
  const title = book.title ? ` “${book.title}”` : "";
  const page = book.page ? ` · p. ${book.page}` : "";
  return `${book.book_title} · ${book.number}${title}${page}`;
}

/** The same box as a dialog, for a quick look from the course page. */
export function BookDialog({ exerciseId, slug, label, onClose }: { exerciseId: number; slug: string; label: string; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return createPortal(
    <div
      className="animate-fade-in fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-zinc-950/50 p-4 sm:p-10"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div role="dialog" aria-label={`Exercise ${label} in the book`} className="w-full max-w-3xl space-y-2">
        <BookPanel exerciseId={exerciseId} slug={slug} />
        <button onClick={onClose} className="rounded-md px-3 py-1.5 text-sm shadow bg-zinc-800">
          Close
        </button>
      </div>
    </div>,
    document.body,
  );
}
