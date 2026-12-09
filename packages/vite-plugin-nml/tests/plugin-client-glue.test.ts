import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, writeFile, mkdir, rm } from "fs/promises";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { createServer } from "vite";
import nmlPlugin from "../src/index.js";
import type { Plugin } from "vite";

const here = dirname(fileURLToPath(import.meta.url));

type Ctx = { error(msg: string): never; warn(msg: string): void };
function ctxWithWarnings(warnings: string[]): Ctx {
  return {
    error(msg: string): never {
      throw new Error(msg);
    },
    warn(msg: string) {
      warnings.push(msg);
    },
  };
}

let tmpDir: string;
beforeEach(async () => {
  tmpDir = await mkdtemp(join(here, ".tmp-glue-"));
});
afterEach(async () => {
  await rm(tmpDir, { recursive: true, force: true });
});

async function fixture(): Promise<string> {
  await mkdir(join(tmpDir, "views", "partials"), { recursive: true });
  await writeFile(join(tmpDir, "views", "partials", "h.nml"), 'h1("Partial")\n', "utf-8");
  const index = join(tmpDir, "views", "index.nml");
  await writeFile(index, 'div\n    @include("partials/h.nml")\n', "utf-8");
  return index;
}

describe("generated client module (change 1)", () => {
  it("imports the browser-safe compiler entry and embeds an includes table instead of readFile", async () => {
    const index = await fixture();
    const plugin = nmlPlugin() as Plugin & { configResolved?: (c: { root: string }) => void };
    plugin.configResolved?.({ root: tmpDir });
    const src = 'div\n    @include("partials/h.nml")\n';
    const result = (await (plugin.transform as Function).call(ctxWithWarnings([]), src, index)) as { code: string };
    expect(result.code).toContain('from "@nml-lang/compiler-ts/client"');
    expect(result.code).toContain("const _includes = ");
    expect(result.code).toContain("includes: _includes");
    expect(result.code).toContain("h1(\\\"Partial\\\")");
    expect(result.code).not.toMatch(/readFile/);
  });

  it("stateful modules carry the same readFile-free table", async () => {
    const index = await fixture();
    const plugin = nmlPlugin() as Plugin & { configResolved?: (c: { root: string }) => void };
    plugin.configResolved?.({ root: tmpDir });
    const src = '@state.n(0)\ndiv\n    @include("partials/h.nml")\n';
    const result = (await (plugin.transform as Function).call(ctxWithWarnings([]), src, index)) as { code: string };
    expect(result.code).toContain("includes: _includes");
    expect(result.code).not.toMatch(/readFile/);
  });
});

describe("warnings surfaced by the transform (change 4)", () => {
  it("calls this.warn with file, line and message for raw HTML, once per message", async () => {
    const plugin = nmlPlugin() as Plugin & { configResolved?: (c: { root: string }) => void; buildStart?: () => void };
    plugin.configResolved?.({ root: tmpDir });
    plugin.buildStart?.call({});
    const warnings: string[] = [];
    const src = "div\n    <span>x</span>";
    await (plugin.transform as Function).call(ctxWithWarnings(warnings), src, join(tmpDir, "a.nml"));
    await (plugin.transform as Function).call(ctxWithWarnings(warnings), src, join(tmpDir, "a.nml"));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("NML warning in a.nml:2");
    expect(warnings[0]).toContain("raw HTML");
  });
});

describe("config hook (change 2)", () => {
  const run = (plugin: Plugin, root: string, command: "build" | "serve", build: Record<string, unknown> = {}) =>
    (plugin.config as Function).call({}, { root, build }, { command, mode: "production" }) as {
      build?: { target?: string; rollupOptions?: { input?: Record<string, string> } };
    };

  it("build with views/index.nml and no index.html supplies the virtual page entry and esnext target", async () => {
    await fixture();
    const out = run(nmlPlugin(), tmpDir, "build");
    expect(out.build?.target).toBe("esnext");
    expect(out.build?.rollupOptions?.input).toEqual({ "nml-entry": "virtual:nml-entry" });
  });

  it("does not override a user-set target or input", async () => {
    await fixture();
    const out = run(nmlPlugin(), tmpDir, "build", { target: "es2022", rollupOptions: { input: { client: "src/c.ts" } } });
    expect(out.build?.target).toBeUndefined();
    expect(out.build?.rollupOptions).toBeUndefined();
  });

  it("an existing index.html means no virtual entry", async () => {
    await fixture();
    await writeFile(join(tmpDir, "index.html"), "<html></html>", "utf-8");
    expect(run(nmlPlugin(), tmpDir, "build").build?.rollupOptions).toBeUndefined();
  });

  it("no .nml pages means nothing is supplied", () => {
    expect(run(nmlPlugin(), tmpDir, "build").build?.rollupOptions).toBeUndefined();
  });

  it("resolves and loads the virtual entry", async () => {
    await fixture();
    const plugin = nmlPlugin();
    run(plugin, tmpDir, "build");
    expect((plugin.resolveId as Function).call({}, "virtual:nml-entry")).toBe("\0virtual:nml-entry");
    const code = await (plugin.load as Function).call(ctxWithWarnings([]), "\0virtual:nml-entry");
    expect(code).toContain("globalThis.__NML_ENTRY__");
  });
});

describe("dev server default page (change 2)", () => {
  it("serves the rendered default page at / when the project has no index.html", async () => {
    await fixture();
    const server = await createServer({
      root: tmpDir,
      configFile: false,
      logLevel: "silent",
      appType: "custom",
      server: { middlewareMode: true },
      plugins: [nmlPlugin({ viewsDir: "views" })],
    });
    try {
      const body = await new Promise<string>((resolveBody, reject) => {
        const res = {
          statusCode: 0,
          headers: {} as Record<string, string>,
          setHeader(k: string, v: string) {
            this.headers[k] = v;
          },
          end(chunk: string) {
            resolveBody(chunk);
          },
        };
        (server.middlewares as unknown as Function)({ url: "/", method: "GET", headers: {} }, res, (err?: unknown) =>
          reject(err ?? new Error("middleware fell through"))
        );
      });
      expect(body).toContain("<h1>Partial</h1>");
      expect(body).toContain('id="nml-app"');
    } finally {
      await server.close();
    }
  });
});
