import { useQuery } from "@tanstack/react-query";
import { Fragment } from "react";
import { Link, useLocation } from "react-router";

import { api, type Course, type SearchHit } from "../api";
import { KIND_BADGE, KIND_LABEL } from "../labels";
import { ErrorState, Loading } from "./States";

/** "… **Gaussian** elimination …" -> text with the matched words highlighted. */
function Snippet({ text }: { text: string }) {
  return (
    <>
      {text.split("**").map((part, i) =>
        i % 2 ? (
          <mark key={i} className="rounded px-0.5 bg-amber-500/40 text-amber-100">
            {part}
          </mark>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        ),
      )}
    </>
  );
}

export function SearchResults({ slug, query, course, courses }: { slug: string; query: string; course?: string; courses: Course[] }) {
  const results = useQuery({
    queryKey: ["search", slug, query, course],
    queryFn: () => api.search(slug, query, course),
    placeholderData: (previous) => previous, // keep old results while typing
  });
  const location = useLocation();
  const back = { library: location.pathname + location.search }; // the viewer's breadcrumb leads back to these results
  if (results.isPending) return <Loading />;
  if (results.error) return <ErrorState error={results.error} />;
  if (results.data.length === 0) {
    return (
      <p className="rounded-xl border-2 border-dashed p-8 text-center text-sm text-zinc-500 border-zinc-700">
        No pages mention “{query}”. Handwritten notes can't be searched; look through that week's lectures instead.
      </p>
    );
  }
  const byId = new Map(courses.map((c) => [c.id, c]));
  // One row per PDF (slide decks repeat content across slides); best match first.
  const groups = new Map<number, SearchHit[]>();
  for (const hit of results.data) groups.set(hit.material_id, [...(groups.get(hit.material_id) ?? []), hit]);
  return (
    <ul className="divide-y rounded-xl border divide-zinc-800 border-zinc-800 bg-zinc-900">
      {[...groups.values()].map(([best, ...more]) => {
        const c = byId.get(best.course_id);
        const viewer = (page: number) => `/s/${slug}/m/${best.material_id}#page=${page}`;
        return (
          <li key={best.material_id} className="px-4 py-3">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="font-mono text-xs font-semibold" style={{ color: c?.color }}>
                {c?.code}
              </span>
              <span className={`rounded-md px-1.5 py-0.5 text-xs ${KIND_BADGE[best.kind]}`}>{KIND_LABEL[best.kind]}</span>
              <Link to={viewer(best.page)} state={back} className="min-w-0 flex-1 truncate font-medium hover:underline">
                {best.title}
              </Link>
            </div>
            <Link to={viewer(best.page)} state={back} className="mt-1 block text-sm text-zinc-400 hover:text-white">
              <span className="mr-1.5 text-xs text-zinc-500">p. {best.page}</span>
              <Snippet text={best.snippet} />
            </Link>
            {more.length > 0 && (
              <p className="mt-1 text-xs text-zinc-500">
                Also on page{more.length > 1 ? "s" : ""}{" "}
                {more.slice(0, 12).map((h, i) => (
                  <Fragment key={h.page}>
                    {i > 0 && ", "}
                    <Link to={viewer(h.page)} state={back} className="underline decoration-zinc-400 hover:text-white">
                      {h.page}
                    </Link>
                  </Fragment>
                ))}
                {more.length > 12 && ` and ${more.length - 12} more`}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}
