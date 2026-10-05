// Unpacks dropped zip files in the browser so each PDF inside goes through the normal upload
// review. The folder a PDF sat in (starting with the zip's own name) is kept as `folder`, because
// names like "DS820_export/Uge 37" are good clues for course and week.

import { unzip, type Unzipped, type UnzipFileInfo } from "fflate";

export interface DroppedFile {
  file: File;
  folder: string; // "" for files dropped directly
}

export interface Expanded {
  files: DroppedFile[];
  notices: string[]; // one line per zip, shown in the review dialog
}

const MAX_ZIP_BYTES = 1024 ** 3; // 1 GB
const MAX_ENTRY_BYTES = 100 * 1024 ** 2; // same limit as the backend's upload
const MAX_NESTING = 2; // zips inside zips inside zips

export const isZip = (f: File) =>
  /\.zip$/i.test(f.name) || f.type === "application/zip" || f.type === "application/x-zip-compressed";

const basename = (path: string) => path.split("/").pop() ?? path;
const stripZip = (name: string) => name.replace(/\.zip$/i, "");
// macOS adds __MACOSX/ folders, "._name" resource forks and .DS_Store files to zips.
const isJunk = (path: string) => path.startsWith("__MACOSX/") || /(^|\/)(\._[^/]*|\.DS_Store)$/.test(path);

export async function expandZips(dropped: File[]): Promise<Expanded> {
  const result: Expanded = { files: [], notices: [] };
  for (const file of dropped) {
    if (isZip(file)) await expandZip(file, file.name, stripZip(file.name), 0, result);
    else result.files.push({ file, folder: "" });
  }
  return result;
}

async function expandZip(zip: Blob, name: string, folder: string, depth: number, result: Expanded) {
  // Reserve this zip's line now so it's listed before any zips nested inside it.
  const line = result.notices.push(`${name}: unpacking…`) - 1;
  if (zip.size > MAX_ZIP_BYTES) {
    result.notices[line] = `${name}: too large to unpack (over 1 GB).`;
    return;
  }

  const skipped: string[] = [];
  const keep = (e: UnzipFileInfo) => {
    if (e.name.endsWith("/") || isJunk(e.name)) return false;
    const isPdf = /\.pdf$/i.test(e.name);
    if (!isPdf && !/\.zip$/i.test(e.name)) {
      skipped.push(basename(e.name));
      return false;
    }
    if (e.originalSize > MAX_ENTRY_BYTES) {
      skipped.push(`${basename(e.name)} (over 100 MB)`);
      return false;
    }
    return true;
  };

  let entries: Unzipped;
  try {
    const bytes = new Uint8Array(await zip.arrayBuffer());
    // fflate's async unzip decompresses in web workers, so big zips don't freeze the page.
    entries = await new Promise((resolve, reject) =>
      unzip(bytes, { filter: keep }, (err, out) => (err ? reject(err) : resolve(out))),
    );
  } catch {
    result.notices[line] = `${name}: couldn't unpack this zip.`;
    return;
  }

  let pdfs = 0;
  for (const path of Object.keys(entries).sort()) {
    const parts = path.split("/");
    const base = parts.pop()!;
    const dir = [folder, ...parts].filter(Boolean).join("/");
    const data = entries[path];
    if (/\.zip$/i.test(base)) {
      const shownName = [...dir.split("/"), base].join(" › ");
      if (depth < MAX_NESTING) await expandZip(new Blob([data as BlobPart]), shownName, `${dir}/${stripZip(base)}`, depth + 1, result);
      else skipped.push(`${base} (nested too deep)`);
      continue;
    }
    result.files.push({ file: new File([data as BlobPart], base, { type: "application/pdf" }), folder: dir });
    pdfs++;
  }

  const found = pdfs === 0 ? "no PDFs inside" : `${pdfs} PDF${pdfs === 1 ? "" : "s"}`;
  const other = skipped.length
    ? `; skipped ${skipped.length} other file${skipped.length === 1 ? "" : "s"}: ${listSome(skipped)}`
    : "";
  result.notices[line] = `${name}: ${found}${other}.`;
}

function listSome(names: string[], max = 4): string {
  return names.length <= max ? names.join(", ") : `${names.slice(0, max).join(", ")} and ${names.length - max} more`;
}
