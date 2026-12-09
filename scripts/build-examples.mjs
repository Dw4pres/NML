// Builds every example end to end with the real `vite` CLI and checks the
// result is a working app (dist/index.html exists, includes were rendered, no
// client bundle mentions a readFile requirement). Run after the packages are
// built: `bun run test:examples`.
import { existsSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(import.meta.url), "..", "..");
const EXAMPLES = {
  "stateless-partials": { expect: ["Stateless app with partials", "partials/card-note.nml", "Built with NML"] },
  "state-partials": { expect: [], bundle: true },
};

let failed = 0;
for (const [name, spec] of Object.entries(EXAMPLES)) {
  const dir = join(root, "examples", name);
  rmSync(join(dir, "dist"), { recursive: true, force: true });
  const res = spawnSync("bun", ["x", "vite", "build"], { cwd: dir, encoding: "utf-8" });
  const problems = [];
  if (res.status !== 0) problems.push(`vite build exited ${res.status}\n${res.stdout}${res.stderr}`);
  const index = join(dir, "dist", "index.html");
  if (!existsSync(index)) problems.push("dist/index.html missing");
  else {
    const html = readFileSync(index, "utf-8");
    for (const needle of spec.expect) if (!html.includes(needle)) problems.push(`dist/index.html lacks "${needle}"`);
  }
  if (spec.bundle) {
    const assets = join(dir, "dist", "assets");
    const js = existsSync(assets) ? readdirSync(assets).filter((f) => f.endsWith(".js")) : [];
    if (js.length === 0) problems.push("no client bundle in dist/assets");
    for (const f of js) {
      if (/readFile/.test(readFileSync(join(assets, f), "utf-8"))) problems.push(`dist/assets/${f} mentions readFile`);
    }
  }
  console.log(`${problems.length ? "FAIL" : "ok  "} examples/${name}`);
  for (const p of problems) console.log(`  - ${p}`);
  if (problems.length) failed++;
}
process.exit(failed ? 1 : 0);
