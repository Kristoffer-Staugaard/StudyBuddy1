import { useQuery } from "@tanstack/react-query";
import { Link, useLocation, useParams } from "react-router";

import { api, materialFileUrl } from "../api";
import { PdfViewer } from "../components/PdfViewer";
import { Breadcrumbs, CourseCrumb } from "../components/Breadcrumbs";
import { ErrorState, Loading } from "../components/States";
import { KIND_BADGE, KIND_LABEL, weekHeading } from "../labels";

export function MaterialViewer() {
  const { slug, id } = useParams();
  // Opened from the Library (its list or its search): lead back there, with its filters and query.
  const fromLibrary = (useLocation().state as { library?: string } | null)?.library;
  const semQuery = useQuery({ queryKey: ["semester", slug], queryFn: () => api.semester(slug!) });
  const matQuery = useQuery({ queryKey: ["materials", slug], queryFn: () => api.materials(slug!) });

  if (semQuery.isPending || matQuery.isPending) return <Loading />;
  if (semQuery.error) return <ErrorState error={semQuery.error} />;
  if (matQuery.error) return <ErrorState error={matQuery.error} />;

  const material = matQuery.data.find((m) => m.id === Number(id));
  if (!material) return <ErrorState error={new Error("This material doesn't exist (anymore).")} />;
  const course = semQuery.data.courses.find((c) => c.id === material.course_id);
  const week = semQuery.data.weeks.find((w) => w.start === material.week_start);

  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <Breadcrumbs
          items={[
            { label: "Overview", to: `/s/${slug}` },
            fromLibrary || !course
              ? { label: "Library", to: fromLibrary ?? `/s/${slug}/library` }
              : { label: <CourseCrumb {...course} />, to: `/s/${slug}/c/${course.code}` },
            { label: material.title },
          ]}
        />
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h1 className="text-xl font-semibold tracking-tight">{material.title}</h1>
          {material.sheet_id && (
            <Link
              to={`/s/${slug}/w/${material.sheet_id}`}
              className="press shrink-0 rounded-md px-2.5 py-1 text-sm font-medium hover:no-underline bg-zinc-100 text-zinc-950 hover:bg-white"
            >
              Work on this sheet
            </Link>
          )}
          <a
            href={materialFileUrl(material.id)}
            target="_blank"
            rel="noreferrer"
            className="press shrink-0 rounded-md border px-2.5 py-1 text-sm hover:border-zinc-500 border-zinc-700"
          >
            Open PDF ↗
          </a>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm text-zinc-500">
          {course && (
            <span className="font-mono text-xs font-semibold" style={{ color: course.color }}>
              {course.code}
            </span>
          )}
          <span className={`rounded-md px-1.5 py-0.5 text-xs ${KIND_BADGE[material.kind]}`}>{KIND_LABEL[material.kind]}</span>
          {week && <span>{weekHeading(week)}</span>}
          <span>
            · {material.page_count} {material.page_count === 1 ? "page" : "pages"}
          </span>
        </div>
      </div>
      <PdfViewer url={materialFileUrl(material.id)} />
    </div>
  );
}
