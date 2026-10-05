// PDF viewer built on PDF.js (via react-pdf). Pages render lazily as you scroll, and
// "#page=N" in the URL jumps to a page (the tutor's slide citations will use this later).

import { useEffect, useRef, useState, type RefObject } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import { useLocation } from "react-router";
import "react-pdf/dist/Page/AnnotationLayer.css";
import "react-pdf/dist/Page/TextLayer.css";

import { ErrorState, Loading } from "./States";

// Must be set in the same module that renders <Document> (see react-pdf README).
pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();

const MAX_WIDTH = 1000;

export function PdfViewer({ url }: { url: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const width = useElementWidth(containerRef);
  const [numPages, setNumPages] = useState(0);
  const [aspect, setAspect] = useState(1.414); // height / width; A4 until we know
  const { hash } = useLocation();
  const jumpedTo = useRef<string | null>(null);

  // Jump once per "#page=N" (not again on every resize).
  useEffect(() => {
    if (!numPages || !width || jumpedTo.current === hash) return;
    jumpedTo.current = hash;
    const page = hash.match(/page=(\d+)/)?.[1];
    if (page) document.getElementById(`page-${page}`)?.scrollIntoView();
  }, [numPages, width, hash]);

  return (
    <div ref={containerRef} className="w-full">
      <Document
        file={url}
        loading={<Loading />}
        error={<ErrorState error={new Error("Couldn't display this PDF.")} />}
        onLoadSuccess={async (pdf) => {
          const first = await pdf.getPage(1);
          const viewport = first.getViewport({ scale: 1 });
          setAspect(viewport.height / viewport.width);
          setNumPages(pdf.numPages);
        }}
      >
        {width > 0 &&
          Array.from({ length: numPages }, (_, i) => (
            <LazyPage key={i} pageNumber={i + 1} width={Math.min(width, MAX_WIDTH)} aspect={aspect} />
          ))}
      </Document>
    </div>
  );
}

function LazyPage({ pageNumber, width, aspect }: { pageNumber: number; width: number; aspect: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [rendered, setRendered] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "1200px 0px" }, // start rendering a bit before the page scrolls into view
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      id={`page-${pageNumber}`}
      className="relative mx-auto mb-4 overflow-hidden bg-white shadow-sm ring-1 ring-zinc-200 dark:ring-zinc-800"
      style={{ width, minHeight: Math.round(width * aspect) }}
    >
      {/* Handwritten notes can be thousands of pen strokes and take a few seconds to draw. */}
      {!rendered && (
        <p className="absolute inset-x-0 top-6 text-center text-sm text-zinc-400">Rendering page {pageNumber}…</p>
      )}
      {visible && <Page pageNumber={pageNumber} width={width} loading="" onRenderSuccess={() => setRendered(true)} />}
    </div>
  );
}

function useElementWidth(ref: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}
