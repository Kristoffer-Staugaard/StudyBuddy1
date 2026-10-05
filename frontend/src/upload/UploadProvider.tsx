// Upload flow: drop PDFs anywhere (or pick them) → each is sent to the backend, which stores it
// in staging and guesses course/week/type → you review the guesses → "Add" files them.

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useMatch, useSearchParams } from "react-router";

import { api, type Course, type MaterialKind, type UploadAnalysis } from "../api";
import { useToast } from "../components/Toast";
import { expandZips, isZip, type DroppedFile } from "./expandZips";
import { isSkipped, UploadDialog } from "./UploadDialog";

export interface UploadRow {
  key: string;
  file: File;
  folder: string; // path inside a dropped zip ("" if dropped directly)
  status: "uploading" | "ready" | "failed" | "adding" | "added";
  error?: string;
  note?: string;
  analysis?: UploadAnalysis;
  include: boolean;
  courseId: number | null;
  courseFromSiblings?: { id: number; reason: string }; // see fillCourseFromSiblings
  weekStart: string | null;
  kind: MaterialKind;
  title: string;
}

export type RowPatch = Partial<Pick<UploadRow, "include" | "courseId" | "weekStart" | "kind" | "title">>;

interface UploadApi {
  enabled: boolean;
  pickFiles: () => void;
  addFiles: (files: File[]) => void;
}

const UploadContext = createContext<UploadApi>({ enabled: false, pickFiles() {}, addFiles() {} });
export const useUpload = () => useContext(UploadContext);

const CONCURRENT_UPLOADS = 3;

/** A PDF with no course clues of its own (handwritten notes, scans) most likely belongs to the
 * same course as the other PDFs from the same zip. Only rows the backend placed count as votes. */
function fillCourseFromSiblings(rows: UploadRow[], courses: Course[]): UploadRow[] {
  const zipOf = (r: UploadRow) => r.folder.split("/")[0];
  return rows.map((r) => {
    const userChose = r.courseId !== null && r.courseId !== r.courseFromSiblings?.id;
    if (r.status !== "ready" || !r.folder || r.analysis?.guess.course_id != null || userChose) return r;
    const votes = new Map<number, number>();
    for (const o of rows) {
      const id = o.analysis?.guess.course_id;
      if (o !== r && id != null && o.folder && zipOf(o) === zipOf(r)) votes.set(id, (votes.get(id) ?? 0) + 1);
    }
    const [top] = [...votes].sort((a, b) => b[1] - a[1]);
    if (!top) return r;
    const code = courses.find((c) => c.id === top[0])?.code ?? "?";
    const reason = `the other files in ${zipOf(r)} are ${code}`;
    return { ...r, courseId: top[0], courseFromSiblings: { id: top[0], reason } };
  });
}
const isPdf = (f: File) => f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf");
let nextKey = 0;

export function UploadProvider({ children }: { children: ReactNode }) {
  const slug = useMatch("/s/:slug/*")?.params.slug;
  const [params] = useSearchParams();
  const { data: sem } = useQuery({
    queryKey: ["semester", slug],
    queryFn: () => api.semester(slug!),
    enabled: !!slug,
  });
  // When the library is filtered to a course, files without a course code default to it.
  const contextCourseId = sem?.courses.find((c) => c.code === params.get("course"))?.id;
  const coursesRef = useRef<Course[]>([]);
  coursesRef.current = sem?.courses ?? [];

  const [rows, setRows] = useState<UploadRow[]>([]);
  const [notices, setNotices] = useState<string[]>([]);
  const [unpacking, setUnpacking] = useState(0); // zips being unpacked right now
  const [open, setOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const queryClient = useQueryClient();
  const toast = useToast();

  const patchRow = useCallback((key: string, patch: Partial<UploadRow>) => {
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  }, []);

  const uploadFiles = useCallback(
    (files: DroppedFile[]) => {
      if (!slug || files.length === 0) return;
      const newRows: UploadRow[] = files.map(({ file, folder }) => ({
        key: String(nextKey++),
        file,
        folder,
        status: isPdf(file) ? "uploading" : "failed",
        error: isPdf(file) ? undefined : "Only PDFs and zip files can be added.",
        include: false,
        courseId: null,
        weekStart: null,
        kind: "other",
        title: file.name,
      }));
      setRows((rs) => [...rs, ...newRows]);

      const queue = newRows.filter((r) => r.status === "uploading");
      const worker = async () => {
        for (let row = queue.shift(); row; row = queue.shift()) {
          const key = row.key;
          try {
            const a = await api.upload(slug, row.file, contextCourseId, row.folder);
            setRows((rs) => {
              const twin = rs.find((r) => r.key !== key && r.analysis?.upload_id === a.upload_id);
              const updated = rs.map((r): UploadRow =>
                r.key !== key
                  ? r
                  : {
                      ...r,
                      status: "ready",
                      analysis: a,
                      include: a.duplicates.length === 0 && !twin,
                      note: twin ? `Same file as “${twin.file.name}”.` : undefined,
                      courseId: a.guess.course_id,
                      weekStart: a.guess.week_start,
                      kind: a.guess.kind,
                      title: a.guess.title,
                    },
              );
              return fillCourseFromSiblings(updated, coursesRef.current);
            });
          } catch (e) {
            patchRow(key, { status: "failed", error: (e as Error).message });
          }
        }
      };
      void Promise.all(Array.from({ length: CONCURRENT_UPLOADS }, worker));
    },
    [slug, contextCourseId, patchRow],
  );

  const addFiles = useCallback(
    (dropped: File[]) => {
      if (!slug || dropped.length === 0) return;
      setOpen(true);
      if (!dropped.some(isZip)) {
        uploadFiles(dropped.map((file) => ({ file, folder: "" })));
        return;
      }
      setUnpacking((n) => n + 1);
      void expandZips(dropped)
        .then(({ files, notices }) => {
          setNotices((ns) => [...ns, ...notices]);
          uploadFiles(files);
        })
        .finally(() => setUnpacking((n) => n - 1));
    },
    [slug, uploadFiles],
  );

  const pickFiles = useCallback(() => inputRef.current?.click(), []);

  const close = useCallback(() => {
    setOpen(false);
    setRows([]);
    setNotices([]);
  }, []);

  const submit = async () => {
    const todo = rows.filter((r) => r.include && r.status === "ready");
    let added = 0;
    for (const r of todo) {
      patchRow(r.key, { status: "adding", error: undefined });
      try {
        await api.createMaterial({
          upload_id: r.analysis!.upload_id,
          filename: r.analysis!.filename,
          course_id: r.courseId!,
          week_start: r.weekStart!,
          kind: r.kind,
          title: r.title.trim(),
        });
        patchRow(r.key, { status: "added" });
        added++;
      } catch (e) {
        patchRow(r.key, { status: "ready", error: (e as Error).message });
      }
    }
    await queryClient.invalidateQueries({ queryKey: ["materials", slug] });
    if (added === todo.length) {
      const skipped = rows.filter(isSkipped);
      if (skipped.length > 0) {
        await api
          .ignoreInInbox(skipped.map((r) => ({ sha256: r.analysis!.upload_id, filename: r.file.name })))
          .catch(() => {}); // only affects what the Inbox suggests; not worth failing the upload for
      }
      void queryClient.invalidateQueries({ queryKey: ["inbox", slug] });
      close();
      toast(`Added ${added} file${added === 1 ? "" : "s"}`);
    }
  };

  // Drag files anywhere over the window.
  useEffect(() => {
    if (!slug) return;
    let depth = 0; // dragenter/dragleave fire for every child element; count to know when we really left
    // Dragging only images (photos of your work) isn't an upload of course material.
    const onlyImages = (e: DragEvent) => {
      const items = Array.from(e.dataTransfer?.items ?? []).filter((i) => i.kind === "file");
      return items.length > 0 && items.every((i) => i.type.startsWith("image/"));
    };
    const hasFiles = (e: DragEvent) => (e.dataTransfer?.types.includes("Files") ?? false) && !onlyImages(e);
    const onEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth++;
      setDragging(true);
    };
    const onLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const anyFiles = (e: DragEvent) => e.dataTransfer?.types.includes("Files") ?? false;
    const onOver = (e: DragEvent) => {
      if (anyFiles(e)) e.preventDefault(); // allow dropping (and never let the browser open the file)
    };
    const onDrop = (e: DragEvent) => {
      if (anyFiles(e)) e.preventDefault(); // don't let the browser navigate to the dropped file
      if (!hasFiles(e)) return; // e.g. a photo dropped next to the workspace's photo area
      depth = 0;
      setDragging(false);
      addFiles(Array.from(e.dataTransfer!.files));
    };
    window.addEventListener("dragenter", onEnter);
    window.addEventListener("dragleave", onLeave);
    window.addEventListener("dragover", onOver);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragenter", onEnter);
      window.removeEventListener("dragleave", onLeave);
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("drop", onDrop);
    };
  }, [slug, addFiles]);

  return (
    <UploadContext.Provider value={{ enabled: !!slug, pickFiles, addFiles }}>
      {children}
      <input
        ref={inputRef}
        type="file"
        accept="application/pdf,.pdf,application/zip,.zip"
        multiple
        hidden
        data-testid="upload-input"
        onChange={(e) => {
          addFiles(Array.from(e.target.files ?? []));
          e.target.value = ""; // allow picking the same file again
        }}
      />
      {dragging && sem && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/40 backdrop-blur-sm">
          <div className="rounded-2xl border-2 border-dashed border-white/70 px-10 py-8 text-lg font-medium text-white">
            Drop PDFs or zip files to add them to {sem.name}
          </div>
        </div>
      )}
      {open && sem && (
        <UploadDialog
          sem={sem}
          rows={rows}
          notices={notices}
          unpacking={unpacking > 0}
          onChange={patchRow}
          onChangeAll={(patch) =>
            setRows((rs) => rs.map((r) => (r.include && r.status === "ready" ? { ...r, ...patch } : r)))
          }
          onSubmit={submit}
          onClose={close}
          onAddMore={pickFiles}
        />
      )}
    </UploadContext.Provider>
  );
}
