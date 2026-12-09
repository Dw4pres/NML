// Runs `tsc --noEmit` in every workspace that has a tsconfig.json.
// (The previous root script, `bun run --filter '*' tsc --noEmit`, failed
// because no package defines a `tsc` script.)
import { existsSync, readdirSync } from "node:fs";
import { join, resolve, relative } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(import.meta.url), "..", "..");
const dirs = [
  ...readdirSync(join(root, "packages")).map((d) => join(root, "packages", d)),
  ...readdirSync(join(root, "examples")).map((d) => join(root, "examples", d)),
].filter((d) => existsSync(join(d, "tsconfig.json")));

// Packages resolve their workspace siblings through dist/, so build the
// libraries first (a clean checkout has no router/vite-plugin dist).
for (const pkg of ["compiler-ts", "state", "router"]) {
  const res = spawnSync("bun", ["run", "build"], { cwd: join(root, "packages", pkg), encoding: "utf-8" });
  if (res.status !== 0) {
    process.stdout.write(res.stdout + res.stderr);
    console.error(`typecheck: prerequisite build of packages/${pkg} failed`);
    process.exit(1);
  }
}

let failed = 0;
for (const dir of dirs) {
  const local = join(dir, "node_modules", ".bin", "tsc");
  const rootBin = join(root, "node_modules", ".bin", "tsc");
  const cmd = existsSync(local) ? [local] : existsSync(rootBin) ? [rootBin] : ["bun", "x", "tsc"];
  const res = spawnSync(cmd[0], [...cmd.slice(1), "--noEmit", "-p", dir], { cwd: dir, encoding: "utf-8" });
  const ok = res.status === 0;
  console.log(`${ok ? "ok  " : "FAIL"} ${relative(root, dir)}`);
  if (!ok) {
    failed++;
    process.stdout.write(res.stdout + res.stderr);
  }
}
if (failed) {
  console.error(`typecheck: ${failed} project(s) failed`);
  process.exit(1);
}
console.log(`typecheck: ${dirs.length} project(s) clean`);
