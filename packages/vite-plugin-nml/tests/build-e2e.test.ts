import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdir, writeFile, readFile, rm, cp, readdir, mkdtemp } from "fs/promises";
import { existsSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { build, createLogger, type InlineConfig, type Logger } from "vite";
import nmlPlugin from "../src/index.js";

// Real `vite build` runs. Scratch projects live inside this package so bare
// imports (@nml-lang/compiler-ts, @nml-lang/state) resolve through its
// node_modules, exactly as they would in a user's project.
const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..", "..", "..");

let scratch: string;
let warnings: string[];

beforeEach(async () => {
  scratch = await mkdtemp(join(here, ".tmp-e2e-"));
  warnings = [];
});
afterEach(async () => {
  await rm(scratch, { recursive: true, force: true });
});

function quietLogger(): Logger {
  const logger = createLogger("silent");
  logger.warn = (msg) => void warnings.push(msg);
  return logger;
}

async function viteBuild(root: string, extra: InlineConfig = {}): Promise<void> {
  await build({
    root,
    configFile: false,
    logLevel: "warn",
    customLogger: quietLogger(),
    plugins: [nmlPlugin({ viewsDir: "views" })],
    ...extra,
    build: { outDir: join(root, "dist"), emptyOutDir: true, ...(extra.build ?? {}) },
  });
}

async function write(root: string, files: Record<string, string>): Promise<void> {
  for (const [name, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, name)), { recursive: true });
    await writeFile(join(root, name), content, "utf-8");
  }
}

async function jsAssets(root: string): Promise<Array<{ name: string; code: string }>> {
  const dir = join(root, "dist", "assets");
  if (!existsSync(dir)) return [];
  const names = (await readdir(dir)).filter((f) => f.endsWith(".js"));
  return Promise.all(names.map(async (name) => ({ name, code: await readFile(join(dir, name), "utf-8") })));
}

const dist = (root: string, file: string): Promise<string> => readFile(join(root, "dist", file), "utf-8");

async function expectBuildError(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return (e as Error).message;
  }
  throw new Error("expected the build to fail");
}

const STATE_FRAGMENT = [
  "@state.count(0)",
  "div",
  '    @include("partials/header.nml")',
  '    p("Count: {{ count }}")',
  '    @include("partials/controls.nml")',
  "",
].join("\n");

const STATE_PARTIALS = {
  "views/partials/header.nml": 'header\n    h1("Header partial")\n',
  "views/partials/controls.nml": '@state.count(0)\ndiv\n    button.on:click("count++") | +1\n    @include("deep/note.nml")\n',
  "views/partials/deep/note.nml": 'small("Deep note partial")\n',
};

describe("change 1: embedded includes — a plugin-built app needs no readFile", () => {
  it("@include partials + @state builds; bundle embeds partial sources and has no readFile requirement", async () => {
    await write(scratch, { "views/index.nml": STATE_FRAGMENT, ...STATE_PARTIALS });
    await viteBuild(scratch);

    const html = await dist(scratch, "index.html");
    expect(html).toContain("Header partial");
    expect(html).toContain("Deep note partial");

    const js = await jsAssets(scratch);
    expect(js.length).toBeGreaterThan(0);
    const bundle = js.map((j) => j.code).join("\n");
    expect(bundle).not.toMatch(/readFile/);
    expect(bundle).not.toMatch(/requires a readFile/);
    // the partial sources travel inside the client module
    expect(bundle).toContain("Header partial");
    expect(bundle).toContain("Deep note partial");
    expect(bundle).toContain("mountNmlState".length ? "data-nml-action" : "");
  });

  it("the built client module re-renders partials from the embedded table (runtime proof)", async () => {
    await write(scratch, { "views/index.nml": STATE_FRAGMENT, ...STATE_PARTIALS });
    // Bundle only the view module as a library so it can be imported and run here
    await viteBuild(scratch, {
      build: {
        lib: { entry: join(scratch, "views/index.nml"), formats: ["es"], fileName: "view" },
        outDir: join(scratch, "dist-lib"),
        target: "esnext",
      },
    });
    const code = await readFile(join(scratch, "dist-lib", "view.js"), "utf-8");
    expect(code).not.toMatch(/readFile/);
    const mod = await import(/* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
    const html: string = await mod.render({ count: 5 });
    expect(html).toContain("Header partial");
    expect(html).toContain("Deep note partial");
    expect(html).toContain("Count: 5");
  });

  it("an unresolvable include is a build error naming the path, the including file and where it looked", async () => {
    await write(scratch, {
      "views/index.nml": 'div\n    @include("partials/missing.nml")\n',
    });
    const msg = await expectBuildError(viteBuild(scratch));
    expect(msg).toContain('@include("partials/missing.nml")');
    expect(msg).toContain("views/index.nml:2");
    expect(msg).toContain(join(scratch, "views/partials/missing.nml"));
    expect(msg).toMatch(/looked for/);
  });

  it("a missing include nested inside a partial names the partial as the includer", async () => {
    await write(scratch, {
      "views/index.nml": 'div\n    @include("partials/a.nml")\n',
      "views/partials/a.nml": 'p\n    @include("gone.nml")\n',
    });
    const msg = await expectBuildError(viteBuild(scratch));
    expect(msg).toContain('@include("gone.nml")');
    expect(msg).toContain("views/partials/a.nml:2");
    expect(msg).toContain(join(scratch, "views/partials/gone.nml"));
  });
});

describe("change 2: zero-config entry + loud failure", () => {
  it("no index.html: a stateless page builds dist/index.html and ships no JavaScript", async () => {
    await write(scratch, {
      "views/index.nml": 'div\n    @include("partials/h.nml")\n    p("Static page")\n',
      "views/partials/h.nml": 'h1("Hello")\n',
    });
    await viteBuild(scratch);
    const html = await dist(scratch, "index.html");
    expect(html).toContain("<h1>Hello</h1>");
    expect(html).toContain("Static page");
    expect(html).toContain('<div id="nml-app">');
    expect(html).not.toContain("<script");
    expect(await jsAssets(scratch)).toEqual([]);
  });

  it("no index.html: a stateful fragment gets a shell, a mount script and a working bundle", async () => {
    await write(scratch, { "views/index.nml": STATE_FRAGMENT, ...STATE_PARTIALS });
    await viteBuild(scratch);
    const html = await dist(scratch, "index.html");
    expect(html).toMatch(/<script type="module" crossorigin src="\/assets\/nml-entry-[\w-]+\.js"><\/script>/);
    expect(html).toContain('<script type="application/json" data-nml-state>{"count":0}</script>');
    const js = (await jsAssets(scratch)).map((j) => j.code).join("\n");
    expect(js).toContain("nml-app");
    expect(js).toContain("data-nml-action");
  });

  it("no index.html: a full @state page keeps its markup and gets the script injected", async () => {
    await write(scratch, {
      "views/index.nml": [
        "@state.count(0)",
        "doctype.html",
        "html",
        "    head",
        "        title | Full",
        "    body",
        '        p("Count: {{ count }}")',
        '        button.on:click("count++") | +1',
        "",
      ].join("\n"),
    });
    await viteBuild(scratch);
    const html = await dist(scratch, "index.html");
    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(html).toMatch(/<script type="module" crossorigin src="\/assets\/nml-entry-[\w-]+\.js"><\/script>\n<\/body>/);
  });

  it("an index.html that wires no .nml entry fails the build loudly, with the fix", async () => {
    await write(scratch, {
      "index.html": '<!doctype html><html><body><div id="app"></div><script type="module" src="/src/main.js"></script></body></html>',
      "src/main.js": 'document.getElementById("app").textContent = "static shell";\n',
      "views/index.nml": 'p("Real app")\n',
    });
    const msg = await expectBuildError(viteBuild(scratch));
    expect(msg).toContain("index.html");
    expect(msg).toContain("no .nml module is wired");
    expect(msg).toContain("static shell");
    expect(msg).toContain('import "../views/index.nml"');
    expect(msg).toContain("delete index.html");
    expect(existsSync(join(scratch, "dist", "index.html"))).toBe(false);
  });

  it("an index.html that imports a .nml view builds, and the view ends up in the bundle", async () => {
    await write(scratch, {
      "index.html": '<!doctype html><html><body><div id="app"></div><script type="module" src="/src/main.js"></script></body></html>',
      "src/main.js": 'import { html } from "../views/index.nml";\ndocument.getElementById("app").innerHTML = html;\n',
      "views/index.nml": 'div\n    @include("partials/p.nml")\n',
      "views/partials/p.nml": 'p("From a partial")\n',
    });
    await viteBuild(scratch);
    const out = await dist(scratch, "index.html");
    expect(out).toContain("/assets/");
    const bundle = (await jsAssets(scratch)).map((j) => j.code).join("\n");
    expect(bundle).toContain("From a partial");
    expect(bundle).not.toMatch(/readFile/);
    // Vite's own index.html owns the path; the SSG copy of views/index.nml is not emitted over it
    expect(out).not.toContain("<p>From a partial</p>");
    expect(warnings).toEqual([]);
  });

  it("with several pages and no index.nml / index.html, the build explains what to create", async () => {
    await write(scratch, { "views/a.nml": 'p("a")', "views/b.nml": 'p("b")' });
    const msg = await expectBuildError(viteBuild(scratch));
    expect(msg).toContain("views/index.nml");
    expect(msg).toContain("views/a.nml");
  });

  it("other pages are still emitted next to the default entry", async () => {
    await write(scratch, { "views/index.nml": 'p("home")', "views/about.nml": 'p("about")' });
    await viteBuild(scratch);
    expect(await dist(scratch, "about.html")).toContain("about");
    expect(await dist(scratch, "index.html")).toContain("home");
  });
});

describe("change 3: indentation tolerance through the plugin", () => {
  for (const [name, unit] of [["2 spaces", "  "], ["a tab", "\t"]] as const) {
    it(`builds a page indented with ${name}`, async () => {
      await write(scratch, {
        "views/index.nml": `div\n${unit}ul\n${unit}${unit}li("one")\n${unit}@include("partials/p.nml")\n`,
        "views/partials/p.nml": `section\n${unit}p("indented partial")\n`,
      });
      await viteBuild(scratch);
      const html = await dist(scratch, "index.html");
      expect(html).toContain("<li>one</li>");
      expect(html).toContain("indented partial");
    });
  }

  it("a mixed-indent file fails the build naming the established unit", async () => {
    await write(scratch, { "views/index.nml": "div\n  ul\n    li\n   p\n" });
    const msg = await expectBuildError(viteBuild(scratch));
    expect(msg).toContain("this file indents with 2 spaces");
    expect(msg).toContain("line 4 uses 3 spaces");
  });
});

describe("change 4: no false greens through the plugin", () => {
  it("single-brace interpolation fails the build and shows {{identifier}}", async () => {
    await write(scratch, { "views/index.nml": 'div\n    p("Hello {name}")\n' });
    const msg = await expectBuildError(viteBuild(scratch));
    expect(msg).toContain("views/index.nml:2");
    expect(msg).toContain("{{name}}");
  });

  it("single-brace interpolation inside a partial fails the build naming the partial", async () => {
    await write(scratch, {
      "views/index.nml": 'div\n    @include("partials/p.nml")\n',
      "views/partials/p.nml": 'p("{oops}")\n',
    });
    const msg = await expectBuildError(viteBuild(scratch));
    expect(msg).toContain("partials/p.nml");
    expect(msg).toContain("{{oops}}");
  });

  it("raw HTML where NML syntax is expected is surfaced as a build warning (not silence)", async () => {
    await write(scratch, { "views/index.nml": 'div\n    <p class="x">hi</p>\n    p("ok")\n' });
    await viteBuild(scratch);
    const text = warnings.join("\n");
    expect(text).toContain("NML warning in views/index.nml:2");
    expect(text).toContain("raw HTML");
  });

  it("warnings from partials are surfaced with the partial's path, once", async () => {
    await write(scratch, {
      "views/index.nml": 'div\n    @include("partials/p.nml")\n',
      "views/partials/p.nml": "div\n    <b>x</b>\n",
    });
    await viteBuild(scratch);
    const hits = warnings.filter((w) => w.includes("partials/p.nml:2"));
    expect(hits).toHaveLength(1);
  });

  it("clean files produce no NML warnings", async () => {
    await write(scratch, { "views/index.nml": 'div\n    p("fine")\n' });
    await viteBuild(scratch);
    expect(warnings.filter((w) => w.includes("NML warning"))).toEqual([]);
  });
});

describe("change 5: both worked examples build end to end", () => {
  const examples = ["stateless-partials", "state-partials"];

  async function copyExample(name: string): Promise<string> {
    const dest = join(scratch, name);
    await cp(join(repoRoot, "examples", name), dest, {
      recursive: true,
      filter: (src) => !/[\\/](node_modules|dist)([\\/]|$)/.test(src),
    });
    return dest;
  }

  for (const name of examples) {
    it(`examples/${name} builds clean (no warnings) with its own files`, async () => {
      const root = await copyExample(name);
      await viteBuild(root);
      const html = await dist(root, "index.html");
      expect(html.length).toBeGreaterThan(100);
      expect(warnings.filter((w) => !/chunk size|sourcemap/i.test(w)), warnings.join("\n")).toEqual([]);
      for (const { code } of await jsAssets(root)) expect(code).not.toMatch(/readFile/);
    });

    it(`examples/${name} without index.html still builds a working dist/index.html`, async () => {
      const root = await copyExample(name);
      await rm(join(root, "index.html"), { force: true });
      await viteBuild(root);
      const html = await dist(root, "index.html");
      expect(html).toMatch(/<h1>|<h1 /);
      for (const { code } of await jsAssets(root)) expect(code).not.toMatch(/readFile/);
    });

    it(`examples/${name} as a 2-space variant compiles`, async () => {
      const root = await copyExample(name);
      const convert = async (dir: string): Promise<void> => {
        for (const entry of await readdir(dir, { withFileTypes: true })) {
          const p = join(dir, entry.name);
          if (entry.isDirectory()) await convert(p);
          else if (entry.name.endsWith(".nml")) {
            const src = await readFile(p, "utf-8");
            await writeFile(p, src.replace(/^( +)/gm, (m) => " ".repeat(m.length / 2)), "utf-8");
          }
        }
      };
      await convert(join(root, "views"));
      await viteBuild(root);
      expect((await dist(root, "index.html")).length).toBeGreaterThan(100);
    });
  }

  it("examples/stateless-partials renders every partial and ships no JavaScript", async () => {
    const root = await copyExample("stateless-partials");
    await viteBuild(root);
    const html = await dist(root, "index.html");
    for (const text of ["NML example", "About this example", "partials/card-note.nml", "Built with NML"]) {
      expect(html).toContain(text);
    }
    expect(await jsAssets(root)).toEqual([]);
  });

  it("examples/state-partials: the bundle embeds the partials and contains data for mountNmlState re-render", async () => {
    const root = await copyExample("state-partials");
    await viteBuild(root);
    const bundle = (await jsAssets(root)).map((j) => j.code).join("\n");
    expect(bundle).toContain("partials/step-note.nml".split("/").pop()!);
    expect(bundle).toContain("Nested partial");
    expect(bundle).toContain("data-nml-action");
  });

  it("examples/state-partials with an unwired index.html fails loudly", async () => {
    const root = await copyExample("state-partials");
    await writeFile(join(root, "src", "main.ts"), 'document.getElementById("app")!.textContent = "dead";\n', "utf-8");
    const msg = await expectBuildError(viteBuild(root));
    expect(msg).toContain("no .nml module is wired");
  });
});
