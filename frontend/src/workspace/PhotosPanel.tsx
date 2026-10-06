// Photos of handwritten work: drop them, paste a screenshot (⌘V), or pick files. iPhone HEIC
// photos are converted to JPEG by the backend.

import { useEffect, useRef, useState } from "react";

import { api, type Photo } from "../api";
import { useConfirm } from "../components/Confirm";

interface Props {
  exerciseId: number;
  photos: Photo[];
  uploading: number;
  onUpload: (files: File[]) => void;
  onChanged: () => void;
}

export const isImage = (f: File) => f.type.startsWith("image/") || /\.(heic|heif)$/i.test(f.name);

export function PhotosPanel({ photos, uploading, onUpload, onChanged }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState<Photo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const confirm = useConfirm();

  const remove = async (photo: Photo) => {
    if (!(await confirm("Delete this photo?", { action: "Delete", danger: true }))) return;
    try {
      await api.deletePhoto(photo.id);
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div className="space-y-3">
      <button
        type="button"
        onClick={() => input.current?.click()}
        className="flex w-full flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-zinc-300 px-4 py-8 text-sm text-zinc-500 hover:border-zinc-400 hover:text-zinc-700 dark:border-zinc-700 dark:hover:text-zinc-300"
      >
        <span className="font-medium">Add photos of your work</span>
        <span className="text-xs">Drop them here, paste a screenshot (⌘V), or click to choose. iPhone photos work too.</span>
      </button>
      <input
        ref={input}
        type="file"
        accept="image/*,.heic,.heif"
        multiple
        hidden
        onChange={(e) => {
          onUpload(Array.from(e.target.files ?? []));
          e.target.value = "";
        }}
      />
      {uploading > 0 && <p className="text-sm text-zinc-500">Uploading {uploading}…</p>}
      {error && <p className="text-sm text-rose-600">{error}</p>}

      {photos.length > 0 && (
        <div className="grid grid-cols-2 gap-3">
          {photos.map((p) => (
            <figure key={p.id} className="group relative overflow-hidden rounded-lg border border-zinc-200 bg-white dark:border-zinc-800">
              <button type="button" onClick={() => setOpen(p)} className="block w-full">
                <img src={p.url} alt="Your work" loading="lazy" className="aspect-[4/3] w-full object-cover" />
              </button>
              <button
                type="button"
                onClick={() => remove(p)}
                className="absolute top-1.5 right-1.5 rounded-md bg-zinc-900/70 px-2 py-0.5 text-xs text-white opacity-0 group-hover:opacity-100 focus:opacity-100"
              >
                Delete
              </button>
            </figure>
          ))}
        </div>
      )}

      {open && <Lightbox photo={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function Lightbox({ photo, onClose }: { photo: Photo; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/90 p-4" onClick={onClose}>
      <img src={photo.url} alt="Your work" className="max-h-full max-w-full rounded-lg" />
    </div>
  );
}
