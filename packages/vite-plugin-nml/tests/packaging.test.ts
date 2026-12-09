import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "fs";
import { execFileSync } from "child_process";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const here = dirname(fileURLToPath(import.meta.url));
const packages = join(here, "..", "..");
const pkg = (dir: string) => JSON.parse(readFileSync(join(packages, dir, "package.json"), "utf-8"));

const SHIPPED: Record<string, string[]> = {
  "compiler-ts": ["examples/stateless-partials/views/index.nml", "examples/state-partials/views/index.nml"],
  "vite-plugin-nml": ["examples/stateless-partials/views/index.nml", "examples/state-partials/views/index.nml"],
  state: ["examples/state-partials/views/index.nml", "examples/state-partials/src/main.ts"],
};

describe("change 5: examples ship in the published tarballs", () => {
  for (const [dir, expected] of Object.entries(SHIPPED)) {
    it(`${dir}: files includes examples, version is 2.4.0, and npm pack lists the example sources`, () => {
      const p = pkg(dir);
      expect(p.version).toBe("2.4.0");
      expect(p.files).toContain("examples");
      const out = execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts=false"], {
        cwd: join(packages, dir),
        encoding: "utf-8",
        stdio: ["ignore", "pipe", "ignore"],
      });
      const listed: string[] = JSON.parse(out)[0].files.map((f: { path: string }) => f.path);
      for (const file of expected) expect(listed, `${dir} tarball`).toContain(file);
      // prepack copies, postpack cleans: nothing is left behind in the working tree
      expect(existsSync(join(packages, dir, "examples"))).toBe(false);
    }, 30_000);
  }

  it("the three changed packages are 2.4.0 and cross-depend on 2.4.0; other packages are untouched", () => {
    expect(pkg("vite-plugin-nml").dependencies).toEqual({ "@nml-lang/compiler-ts": "^2.4.0", "@nml-lang/state": "^2.4.0" });
    for (const dir of ["router", "cli", "bun-server"]) expect(pkg(dir).version).not.toBe("2.4.0");
  });
});
