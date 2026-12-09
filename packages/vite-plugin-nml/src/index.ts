/**
 * vite-plugin-nml
 *
 * Vite transform plugin for NML files.
 *
 * In dev mode: transforms *.nml imports to an ES module exporting:
 *   - default: () => string  (render function, accepts optional context)
 *   - html: string           (pre-rendered with empty context)
 *
 * In build mode: also emits a compiled HTML file for each NML file
 * found under views/ (for static/SSG builds).
 *
 * HMR: invalidates the module when the .nml source changes.
 *
 * Client builds embed every @include'd partial in the emitted module, so a
 * browser never needs a readFile. An @include that cannot be resolved at
 * build time is a build error.
 *
 * Entry strategy: with .nml pages but no index.html, the plugin supplies a
 * default page entry (dist/index.html from views/index.nml). With an
 * index.html that wires no .nml module, the build fails loudly.
 */

import type { Plugin, ViteDevServer } from "vite";
import { readFile, writeFile, mkdir } from "fs/promises";
import { existsSync, readdirSync } from "fs";
import { resolve, relative, join, dirname } from "path";
import {
  buildAstWithState,
  buildStatsFile,
  computeFileStats,
  generateHtml,
  NMLParserError,
  type ASTNode,
  type FileStats,
  type NMLDiagnostic,
} from "@nml-lang/compiler-ts";

export interface NmlPluginOptions {
  /** Directory to scan for .nml files in build mode. Default: "views" */
  viewsDir?: string;
  /**
   * Map of named component maps to load from a .nml file on disk.
   * Key = component map name (unused for now — loaded via componentsFile).
   */
  componentsFile?: string;
  /** Extra context variables available to all templates. Default: {} */
  globalContext?: Record<string, unknown>;
  /**
   * Emit nml-stats.json on `vite build`. `true` (default) writes it to
   * <outDir>/nml-stats.json; a string writes to that path (resolved from the
   * project root); `false` disables emission.
   */
  stats?: boolean | string;
}

// ---------------------------------------------------------------------------
// @include support
// ---------------------------------------------------------------------------

/** A build error whose message is already complete (names files, lines, paths). */
class NmlBuildError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NmlBuildError";
  }
}

type Warn = { warn?: (message: string) => void };

// Mirrors the compiler renderer's own path rules so the keys embedded in the
// emitted module are exactly the paths the renderer will look up.
function resolveIncludePath(basePath: string, relativePath: string): string {
  const base = basePath.replace(/\\/g, "/");
  const i = base.lastIndexOf("/");
  const dir = i === -1 ? "." : base.slice(0, i);
  const segments: string[] = [];
  for (const seg of `${dir}/${relativePath}`.replace(/\/+/g, "/").replace(/\\/g, "/").split("/")) {
    if (seg === "..") segments.pop();
    else if (seg !== ".") segments.push(seg);
  }
  return segments.join("/");
}

function collectIncludes(nodes: ASTNode[], out: ASTNode[] = []): ASTNode[] {
  for (const n of nodes) {
    if (n.element === "@include") out.push(n);
    collectIncludes(n.children ?? [], out);
    if (n.elseBranch) collectIncludes(n.elseBranch, out);
    if (n.elseifBranch) collectIncludes(n.elseifBranch, out);
  }
  return out;
}

interface IncludeGraph {
  /** Source of every transitively included file, keyed by resolved path. */
  sources: Record<string, string>;
  /** Warnings from the included partials, with the file they came from. */
  warnings: Array<{ file: string; warning: NMLDiagnostic }>;
}

/**
 * Walk the @include graph from an entry file and return the sources of every
 * transitively included file, keyed by resolved path. Throws NmlBuildError for
 * a missing, unparseable or circular include, naming the include path, the
 * including file and where the compiler looked.
 */
async function collectIncludedSources(
  entryPath: string,
  ast: ASTNode[],
  root: string
): Promise<IncludeGraph> {
  const sources: Record<string, string> = {};
  const warnings: IncludeGraph["warnings"] = [];
  const show = (p: string): string => (p.startsWith(root) ? relative(root, p) || p : p);

  async function walk(basePath: string, nodes: ASTNode[], stack: string[]): Promise<void> {
    for (const node of collectIncludes(nodes)) {
      const rel = node.attributes["file"] as string;
      const abs = resolveIncludePath(basePath, rel);
      const from = `${show(basePath)}:${node.loc.line}`;
      if (stack.includes(abs)) {
        throw new NmlBuildError(
          `Circular @include("${rel}") in ${from} — "${show(abs)}" is already in the include stack (${stack.map(show).join(" -> ")})`
        );
      }
      let src = sources[abs];
      if (src === undefined) {
        try {
          src = await readFile(abs, "utf-8");
        } catch {
          throw new NmlBuildError(
            `@include("${rel}") in ${from} cannot be resolved — looked for "${abs}" ` +
              `(include paths are relative to the including file's directory, "${dirname(basePath)}"); the file does not exist or is unreadable`
          );
        }
        sources[abs] = src;
      }
      let partial: ReturnType<typeof buildAstWithState>;
      try {
        partial = buildAstWithState(src);
      } catch (err) {
        if (err instanceof NMLParserError) {
          throw new NmlBuildError(
            `NML parse error in ${show(abs)}:${err.loc.line}:${err.loc.column} — ${err.message} (included from ${from})`
          );
        }
        throw err;
      }
      for (const warning of partial.warnings) warnings.push({ file: abs, warning });
      await walk(abs, partial.ast, [...stack, abs]);
    }
  }

  await walk(entryPath, ast, [entryPath]);
  return { sources, warnings };
}

function formatWarning(root: string, file: string, w: NMLDiagnostic): string {
  return `NML warning in ${relative(root, file)}:${w.loc.line}:${w.loc.column} — ${w.message}`;
}

// ---------------------------------------------------------------------------
// Module transform: .nml → ES module
// ---------------------------------------------------------------------------

interface EsmResult {
  code: string;
  warnings: Array<{ file: string; warning: NMLDiagnostic }>;
}

async function nmlToEsm(source: string, id: string, globalContext: Record<string, unknown>, root: string): Promise<EsmResult> {
  // Validate by parsing (throws NMLParserError on bad input) and collect
  // the file's @state declarations. buildAstWithState runs the same
  // pipeline as buildAst, so validation behavior is unchanged.
  const { ast, state, warnings: ownWarnings } = buildAstWithState(source);
  const hasState = Object.keys(state).length > 0;

  // Browsers have no filesystem: resolve every transitively @included file at
  // build time and embed the sources. The renderer reads them from this table;
  // the client entry of the compiler has no readFile path at all.
  const { sources: includes, warnings: includeWarnings } = await collectIncludedSources(id, ast, root);
  const warnings = [...ownWarnings.map((warning) => ({ file: id, warning })), ...includeWarnings];
  const hasIncludes = Object.keys(includes).length > 0;
  const includeDecl = hasIncludes
    ? `const _includes = ${JSON.stringify(includes)};
const _renderOpts = { basePath: ${JSON.stringify(id)}, includes: _includes };
`
    : "";
  const optsArg = hasIncludes ? ", _renderOpts" : "";

  // Emit an ES module that re-parses + renders at runtime.
  // This keeps the module hot-reloadable and context-dynamic.
  const escaped = JSON.stringify(source);
  const ctxJson = JSON.stringify(globalContext);
  // Use the module id as the HMR channel key so each .nml file patches its own DOM nodes.
  const hmrKey = JSON.stringify(id);

  // Stateless files emit the original module byte-for-byte (regression-tested).
  // Stateful files get @state seeding, an SSR payload, and — for full pages —
  // an auto-mount block. See the stateful branch below.
  if (!hasState) {
    return { warnings, code: `
import { buildAst, generateHtml } from "@nml-lang/compiler-ts/client";

const _source = ${escaped};
const _globalContext = ${ctxJson};
const _hmrKey = ${hmrKey};
${includeDecl}
export async function render(context = {}) {
  const ast = buildAst(_source);
  return generateHtml(ast, 0, { ..._globalContext, ...context }${optsArg});
}

export const html = await render();
export default render;

if (import.meta.hot) {
  import.meta.hot.on("nml:update", async (data) => {
    if (data.id !== _hmrKey) return;
    const newHtml = data.html;
    document.querySelectorAll("[data-nml-src]").forEach((el) => {
      if (el.getAttribute("data-nml-src") === _hmrKey) {
        el.innerHTML = newHtml;
      }
    });
    if (!document.querySelector("[data-nml-src]")) {
      import.meta.hot.invalidate();
    }
  });
  import.meta.hot.accept();
}
`.trimStart() };
  }

  // Stateful files: seed @state into render() (mirroring TSCompiler.render —
  // explicit context wins on name collision) and append the SSR payload, so
  // the emitted module renders initial state correctly on its own.
  const stateJson = JSON.stringify(state);
  // Full-page heuristic: a top-level `html` element or `doctype.html`. Only
  // full pages auto-mount; a fragment with @state is mounted manually by the
  // app (see docs/templating.md). Nested `html` elements do not count.
  const isFullPage = ast.some(
    (n) => n.element === "html" || n.element === "doctype"
  );

  const mountImport = isFullPage
    ? `import { mountNmlState } from "@nml-lang/state";\n`
    : "";
  const autoMount = isFullPage
    ? `
let _stateMount = null;

if (typeof document !== "undefined") {
  // The page is already server-rendered with initial state; mounting only
  // wires the listeners. Prefer the SSR payload script when present (it
  // reflects context overrides); fall back to the embedded initial state.
  var _payloadEl = document.querySelector("script[data-nml-state]");
  var _initial = _initialState;
  try {
    if (_payloadEl && _payloadEl.textContent) _initial = JSON.parse(_payloadEl.textContent);
  } catch (e) { /* fall back to the embedded initial state */ }
  _stateMount = mountNmlState({ render: render, initial: _initial });
}
`
    : "";

  return { warnings, code: `
import { buildAst, generateHtml } from "@nml-lang/compiler-ts/client";
${mountImport}
const _source = ${escaped};
const _globalContext = ${ctxJson};
const _hmrKey = ${hmrKey};
const _initialState = ${stateJson};
const _stateKeys = Object.keys(_initialState);
${includeDecl}
function _withStatePayload(html, merged) {
  var effective = {};
  for (var k = 0; k < _stateKeys.length; k++) {
    var key = _stateKeys[k];
    var v = merged[key];
    effective[key] = v === undefined ? _initialState[key] : v;
  }
  // NOTE: this string is GENERATED code, not code that runs here. The
  // generated module is parsed as JS, so the replacement string must be
  // written with a doubled backslash in this template (four here) — the
  // emitted text needs "\\u003c", which parses to the 6-char escape. A
  // single backslash here would emit "\u003c", which parses to "<" and
  // silently disables the escape on every client-side re-render.
  var script = '<script type="application/json" data-nml-state>' + JSON.stringify(effective).replace(/</g, "\\\\u003c") + '</script>';
  if (html.indexOf("</body>") !== -1) return html.replace("</body>", script + "\\n</body>");
  return html + "\\n" + script;
}

export async function render(context = {}) {
  const ast = buildAst(_source);
  const merged = { ..._initialState, ..._globalContext, ...context };
  const html = await generateHtml(ast, 0, merged${optsArg});
  return _withStatePayload(html, merged);
}

export const html = await render();
export default render;
${autoMount}
if (import.meta.hot) {
  import.meta.hot.on("nml:update", async (data) => {
    if (data.id !== _hmrKey) return;
    const newHtml = data.html;
    document.querySelectorAll("[data-nml-src]").forEach((el) => {
      if (el.getAttribute("data-nml-src") === _hmrKey) {
        el.innerHTML = newHtml;
      }
    });
    if (!document.querySelector("[data-nml-src]")) {
      import.meta.hot.invalidate();
    }
  });
  import.meta.hot.accept();
}
`.trimStart() };
}

/**
 * Render NML source with @state seeded, plus the SSR payload when state is
 * present — the build-time / HMR equivalent of TSCompiler.render. Used by
 * handleHotUpdate and generateBundle so server-rendered and SSG HTML for
 * stateful pages show initial values and carry the payload.
 */
async function renderWithState(
  source: string,
  context: Record<string, unknown>,
  filePath: string
): Promise<{ html: string; warnings: NMLDiagnostic[]; isFullPage: boolean; hasState: boolean }> {
  const { ast, state, warnings } = buildAstWithState(source);
  const merged = { ...state, ...context };
  let html = await generateHtml(ast, 0, merged, {
    basePath: filePath,
    readFile: (p) => readFile(p, "utf-8"),
  });
  const hasState = Object.keys(state).length > 0;
  if (hasState) {
    const effective: Record<string, unknown> = {};
    for (const key of Object.keys(state)) {
      const v = merged[key];
      effective[key] = v === undefined ? state[key] : v;
    }
    const script = `<script type="application/json" data-nml-state>${JSON.stringify(effective).replace(/</g, "\\u003c")}</script>`;
    html = html.includes("</body>")
      ? html.replace("</body>", `${script}\n</body>`)
      : html + `\n${script}`;
  }
  const isFullPage = ast.some((n) => n.element === "html" || n.element === "doctype");
  return { html, warnings, isFullPage, hasState };
}

// ---------------------------------------------------------------------------
// Zero-config page entry
// ---------------------------------------------------------------------------

const ENTRY_ID = "virtual:nml-entry";
const RESOLVED_ENTRY_ID = "\0virtual:nml-entry";
const ENTRY_CHUNK_NAME = "nml-entry";
const FRAGMENT_ROOT_ID = "nml-app";

function collectNmlFilesSync(dir: string): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const results: string[] = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) results.push(...collectNmlFilesSync(full));
    else if (entry.name.endsWith(".nml")) results.push(full);
  }
  return results.sort();
}

/** The page the default entry serves: views/index.nml, or the only .nml file. */
function findDefaultEntry(root: string, viewsDir: string): string | null {
  const dir = join(root, viewsDir);
  const files = collectNmlFilesSync(dir);
  if (files.length === 0) return null;
  const index = join(dir, "index.nml");
  if (files.includes(index)) return index;
  if (files.length === 1) return files[0];
  throw new NmlBuildError(
    `NML: found .nml pages but no ${viewsDir}/index.nml and no index.html, so there is no page entry. ` +
      `Found: ${files.map((f) => relative(root, f)).join(", ")}. ` +
      `Create ${viewsDir}/index.nml (the plugin then supplies the entry), or add an index.html whose module script imports one of them.`
  );
}

function injectBeforeBodyEnd(html: string, snippet: string): string {
  return html.includes("</body>") ? html.replace("</body>", `${snippet}\n</body>`) : `${html}\n${snippet}`;
}

/** The page's HTML as dist/index.html: full pages as-is, fragments in a minimal shell. */
function entryHtml(page: { html: string; isFullPage: boolean }, title: string): string {
  if (page.isFullPage) return page.html;
  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${title}</title>`,
    "</head>",
    "<body>",
    `<div id="${FRAGMENT_ROOT_ID}">`,
    page.html,
    "</div>",
    "</body>",
    "</html>",
  ].join("\n");
}

// ---------------------------------------------------------------------------
// Plugin factory
// ---------------------------------------------------------------------------

export default function nmlPlugin(options: NmlPluginOptions = {}): Plugin {
  const {
    viewsDir = "views",
    globalContext = {},
    stats = true,
  } = options;

  let root = process.cwd();
  let base = "/";
  let isBuild = false;
  let skipEntryChecks = false;
  // Page served by the plugin-supplied entry (no index.html in the project)
  let zeroConfigEntry: string | null = null;
  // Per-build record of every .nml module the plugin emitted (source + module size)
  const modules = new Map<string, { source: string; moduleBytes: number }>();
  const warned = new Set<string>();
  const statsKey = (file: string): string => relative(root, file).split("\\").join("/");

  const surface = (ctx: Warn, file: string, warnings: NMLDiagnostic[]): void => {
    for (const w of warnings) {
      const message = formatWarning(root, file, w);
      if (warned.has(message)) continue;
      warned.add(message);
      ctx.warn?.(message);
    }
  };

  return {
    name: "vite-plugin-nml",
    enforce: "pre",

    config(userConfig, env) {
      const cfgRoot = resolve(userConfig.root ?? process.cwd());
      const out: { build?: Record<string, unknown> } = {};
      // The view modules use top-level await; Vite's default target rejects it.
      if (env.command === "build" && userConfig.build?.target === undefined) out.build = { target: "esnext" };

      zeroConfigEntry = null;
      if (existsSync(join(cfgRoot, "index.html"))) return out;
      const hasOwnInput = userConfig.build?.rollupOptions?.input !== undefined || !!userConfig.build?.lib || !!userConfig.build?.ssr;
      if (hasOwnInput) return out;
      let entry: string | null = null;
      try {
        entry = findDefaultEntry(cfgRoot, viewsDir);
      } catch (err) {
        if (env.command === "build") throw err;
      }
      if (!entry) return out;
      zeroConfigEntry = entry;
      if (env.command === "build") {
        out.build = { ...out.build, rollupOptions: { input: { [ENTRY_CHUNK_NAME]: ENTRY_ID } } };
      }
      return out;
    },

    configResolved(config) {
      root = config.root;
      base = config.base ?? "/";
      isBuild = config.command === "build";
      skipEntryChecks = !!config.build?.ssr || !!config.build?.lib;
    },

    buildStart() {
      modules.clear();
      warned.clear();
    },

    // Dev: serve the default page when the project has no index.html
    configureServer(server: ViteDevServer) {
      server.middlewares.use(async (req, res, next) => {
        const url = (req.url ?? "").split("?")[0];
        if (!zeroConfigEntry || (url !== "/" && url !== "/index.html") || existsSync(join(root, "index.html"))) {
          return next();
        }
        try {
          const src = await readFile(zeroConfigEntry, "utf-8");
          const page = await renderWithState(src, globalContext, zeroConfigEntry);
          const snippet = `<script type="module">import "${ENTRY_ID}";</script>`;
          const html = await server.transformIndexHtml(
            req.url ?? "/",
            injectBeforeBodyEnd(entryHtml(page, "NML app"), snippet)
          );
          res.statusCode = 200;
          res.setHeader("Content-Type", "text/html");
          res.end(html);
        } catch (err) {
          next(err);
        }
      });
    },

    // Transform *.nml imports to ES modules
    async transform(code, id) {
      if (!id.endsWith(".nml")) return null;

      try {
        const { code: emitted, warnings } = await nmlToEsm(code, id, globalContext, root);
        for (const { file, warning } of warnings) surface(this as unknown as Warn, file, [warning]);
        if (stats !== false) modules.set(id, { source: code, moduleBytes: Buffer.byteLength(emitted, "utf-8") });
        return {
          code: emitted,
          map: null,
        };
      } catch (err) {
        if (err instanceof NmlBuildError) this.error(err.message);
        if (err instanceof NMLParserError) {
          const rel = relative(root, id);
          this.error(`NML parse error in ${rel}:${err.loc.line}:${err.loc.column} — ${err.message}`);
        }
        throw err;
      }
    },

    // Resolve bare .nml imports without extension
    resolveId(id, importer) {
      if (id === ENTRY_ID) return RESOLVED_ENTRY_ID;
      if (id.endsWith(".nml") && importer) {
        return resolve(importer, "..", id);
      }
      return null;
    },

    // Load .nml files from disk (needed when Vite doesn't auto-read them)
    async load(id) {
      if (id === RESOLVED_ENTRY_ID) {
        // Stateless pages ship no JavaScript; the placeholder export keeps the chunk
        // non-empty for Rollup and generateBundle drops it.
        const placeholder = "globalThis.__NML_ENTRY__ = true;\n";
        if (!zeroConfigEntry) return placeholder;
        const src = await readFile(zeroConfigEntry, "utf-8");
        let parsed: ReturnType<typeof buildAstWithState>;
        try {
          parsed = buildAstWithState(src);
        } catch (err) {
          if (err instanceof NMLParserError) {
            this.error(`NML parse error in ${relative(root, zeroConfigEntry)}:${err.loc.line}:${err.loc.column} — ${err.message}`);
          }
          throw err;
        }
        const { state, ast } = parsed;
        if (Object.keys(state).length === 0) return placeholder;
        const file = JSON.stringify(zeroConfigEntry);
        const isFullPage = ast.some((n) => n.element === "html" || n.element === "doctype");
        // Full pages auto-mount from their own module; fragments are mounted here.
        if (isFullPage) return `import ${file};\n`;
        return [
          `import * as view from ${file};`,
          `import { mountNmlState } from "@nml-lang/state";`,
          `if (typeof document !== "undefined") {`,
          `  mountNmlState({ render: view, root: document.getElementById("${FRAGMENT_ROOT_ID}") ?? document.body });`,
          `}`,
          "",
        ].join("\n");
      }
      if (!id.endsWith(".nml")) return null;
      try {
        return await readFile(id, "utf-8");
      } catch {
        return null;
      }
    },

    // HMR: DOM-patch .nml files without a full page reload
    async handleHotUpdate({ file, server }: { file: string; server: ViteDevServer }) {
      if (!file.endsWith(".nml")) return;

      const mod = server.moduleGraph.getModuleById(file);
      if (mod) server.moduleGraph.invalidateModule(mod);

      // Re-render the changed file and push an nml:update event to the client.
      // The client-side HMR handler (injected by nmlToEsm) patches the DOM in place.
      // State is seeded so stateful fragments re-render with initial values.
      // NOTE (v1 limit): HMR resets state to initial values. The auto-mount
      // block re-mounts on module re-import, and mountNmlState destroys any
      // previous mount for the same root, so listeners never double-fire —
      // but state changed since page load is lost on a hot update.
      try {
        const src = await readFile(file, "utf-8");
        const { html } = await renderWithState(src, globalContext, file);
        server.ws.send({
          type: "custom",
          event: "nml:update",
          data: { id: file, html },
        });
      } catch {
        // Parse error — fall back to full reload so Vite can show the overlay
        server.ws.send({ type: "full-reload" });
      }

      return [];
    },

    // Build mode: emit compiled HTML for each views/*.nml
    async generateBundle(_options, bundle) {
      const viewsPath = join(root, viewsDir);
      const files = await collectNmlFiles(viewsPath);
      const rendered = new Map<string, { source: string; html: string }>();
      const outputs = bundle ?? {};
      const hasIndexHtml = existsSync(join(root, "index.html"));

      // An index.html that loads no .nml module ships the static shell as the
      // app. That is a dead page with a green build — refuse it.
      if (isBuild && !skipEntryChecks && hasIndexHtml && files.length > 0 && typeof this.getModuleIds === "function") {
        const wired = [...this.getModuleIds()].some((id) => id.endsWith(".nml"));
        if (!wired) {
          const found = files.map((f) => relative(root, f)).join(", ");
          this.error(
            `NML: index.html is the build entry but no .nml module is wired into it, so the build would emit only the static shell as the app (found .nml files: ${found}).\n` +
              `Fix: import a view from the page's module script — add <script type="module" src="/src/main.js"></script> to index.html, with src/main.js containing: import "../${relative(root, files[0]).split("\\").join("/")}";\n` +
              `Or delete index.html and let the plugin supply the default page entry from ${viewsDir}/index.nml.`
          );
        }
      }

      for (const filePath of files) {
        const src = await readFile(filePath, "utf-8").catch(() => null);
        if (!src) continue;

        try {
          // Resolve every @include now so a missing partial fails the build, naming path + includer
          const { ast } = buildAstWithState(src);
          const { warnings: partialWarnings } = await collectIncludedSources(filePath, ast, root);
          for (const { file, warning } of partialWarnings) surface(this, file, [warning]);

          const page = await renderWithState(src, globalContext, filePath);
          surface(this, filePath, page.warnings);
          const isEntry = filePath === zeroConfigEntry;
          const fileName = isEntry ? "index.html" : relative(viewsPath, filePath).replace(/\.nml$/, ".html");
          let html = page.html;

          if (isEntry) {
            html = entryHtml(page, "NML app");
            const chunk = Object.values(outputs).find(
              (o) => o.type === "chunk" && o.isEntry && o.facadeModuleId === RESOLVED_ENTRY_ID
            );
            if (chunk) {
              if (page.hasState) {
                const prefix = base === "" || base === "./" ? "./" : base.endsWith("/") ? base : `${base}/`;
                html = injectBeforeBodyEnd(html, `<script type="module" crossorigin src="${prefix}${chunk.fileName}"></script>`);
              } else {
                // Stateless pages ship no JavaScript: drop the empty entry chunk
                delete outputs[chunk.fileName];
              }
            }
          } else if (fileName === "index.html" && hasIndexHtml) {
            // The project's own index.html owns this path (it is the wired entry)
            continue;
          }

          rendered.set(filePath, { source: src, html: page.html });
          this.emitFile({
            type: "asset",
            fileName,
            source: html,
          });
        } catch (err) {
          if (err instanceof NmlBuildError) this.error(err.message);
          if (err instanceof NMLParserError) {
            const rel = relative(root, filePath);
            this.error(`NML parse error in ${rel}:${err.loc.line}:${err.loc.column} — ${err.message}`);
          }
          throw err;
        }
      }

      if (stats === false) return;

      const entries: FileStats[] = [];
      for (const id of new Set([...modules.keys(), ...rendered.keys()])) {
        const mod = modules.get(id);
        const view = rendered.get(id);
        const fileStats = computeFileStats((view ?? mod)!.source, { path: statsKey(id), html: view?.html });
        fileStats.moduleBytes = mod?.moduleBytes ?? 0;
        entries.push(fileStats);
      }
      if (entries.length === 0) return;
      const json = JSON.stringify(buildStatsFile(entries), null, 2) + "\n";
      if (typeof stats === "string") {
        const target = resolve(root, stats);
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, json, "utf-8");
      } else {
        this.emitFile({ type: "asset", fileName: "nml-stats.json", source: json });
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function collectNmlFiles(dir: string): Promise<string[]> {
  const { readdir } = await import("fs/promises");
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const results: string[] = [];

  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await collectNmlFiles(fullPath)));
    } else if (entry.name.endsWith(".nml")) {
      results.push(fullPath);
    }
  }
  return results;
}
