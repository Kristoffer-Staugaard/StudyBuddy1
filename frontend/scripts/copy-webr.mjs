// Copies R for the browser (webR) from node_modules into public/webr, so the R tab loads R from
// this Mac instead of the internet, always matching the installed webr version. Runs after
// `npm install`; public/webr is generated, not in git. (R packages like glue still come from
// repo.r-wasm.org the first time they're used.)
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const from = join(root, "node_modules", "webr", "dist");
const to = join(root, "public", "webr");

if (!existsSync(from)) {
  console.warn("copy-webr: webr isn't installed, skipping");
  process.exit(0);
}
rmSync(to, { recursive: true, force: true });
mkdirSync(to, { recursive: true });
for (const name of ["R.js", "R.wasm", "webr-worker.js", "libRblas.so", "libRlapack.so", "vfs"]) {
  cpSync(join(from, name), join(to, name), { recursive: true });
}
console.log("copy-webr: R for the browser is in public/webr");
