// Copies the repo-root examples/ into a package directory so `npm pack` /
// `npm publish` ship them (the `files` field can only list paths inside the
// package). Wired as `prepack` / `postpack` in the publishing packages.
//
//   node ../../scripts/sync-examples.mjs <package-dir-name>   # copy (prepack)
//   node ../../scripts/sync-examples.mjs --clean              # remove (postpack)
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(fileURLToPath(import.meta.url), "..", "..");
const SHIPPED = {
  "compiler-ts": ["stateless-partials", "state-partials"],
  "vite-plugin-nml": ["stateless-partials", "state-partials"],
  state: ["state-partials"],
};
const SKIP = new Set(["node_modules", "dist"]);

const arg = process.argv[2];
const target = join(process.cwd(), "examples");

if (arg === "--clean") {
  rmSync(target, { recursive: true, force: true });
} else {
  const names = SHIPPED[arg];
  if (!names) {
    console.error(`sync-examples: unknown package "${arg}" (expected one of ${Object.keys(SHIPPED).join(", ")})`);
    process.exit(1);
  }
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });
  for (const name of names) {
    const from = join(repoRoot, "examples", name);
    if (!existsSync(from)) {
      console.error(`sync-examples: ${from} does not exist`);
      process.exit(1);
    }
    cpSync(from, join(target, name), { recursive: true, filter: (src) => !SKIP.has(src.split(/[\\/]/).pop()) });
  }
}
