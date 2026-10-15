// "From the book": a sheet exercise that only points at the textbook ("Section 1.1: Exercise 13
// a, c, e, g"), shown cut out of the book's page, so the math looks exactly as printed.

import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router";

import { api, type BookExercise } from "../api";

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
    <section className="rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-sm">
        <span className="font-medium">From the book</span>
        <span className="min-w-0 flex-1 truncate text-zinc-500">{heading(book)}</span>
        {book.page && book.material_id && (
          <Link to={`/s/${slug}/m/${book.material_id}#page=${book.page}`} className="text-zinc-500 hover:text-zinc-900 dark:hover:text-white">
            Open in book →
          </Link>
        )}
        {book.found && book.images.length > 0 && (
          <button onClick={toggle} className="text-zinc-500 hover:text-zinc-900 dark:hover:text-white">
            {hidden ? "Show" : "Hide"}
          </button>
        )}
      </header>
      {!hidden && <BookBody book={book} />}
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
      <BookBody book={book} bare />
    </div>
  );
}

function BookBody({ book, bare = false }: { book: BookExercise; bare?: boolean }) {
  const frame = bare ? "" : "border-t border-zinc-200 px-4 py-3 dark:border-zinc-800";
  if (!book.found) {
    return <p className={`text-sm text-zinc-500 ${frame}`}>{book.message}</p>;
  }
  return (
    <div className={`space-y-2 ${frame}`}>
      {(book.parts || book.starred || book.note) && (
        <p className="flex flex-wrap gap-x-3 gap-y-1 text-sm">
          {book.parts && <span className="font-medium">Do parts {[...book.parts].join(", ")}</span>}
          {book.starred && <span className="text-amber-700 dark:text-amber-400">Marked difficult in the book</span>}
          {book.note && <span className="text-zinc-500">{book.note}</span>}
        </p>
      )}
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
      {book.images.length === 0 && (
        <p className="text-sm text-zinc-500">Found on page {book.page}, but couldn't cut it out: open the book there.</p>
      )}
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
        <button onClick={onClose} className="rounded-md bg-white px-3 py-1.5 text-sm shadow dark:bg-zinc-800">
          Close
        </button>
      </div>
    </div>,
    document.body,
  );
}
