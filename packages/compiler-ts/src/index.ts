/**
 * @nml/compiler-ts — public API
 *
 * Exports the CompilerAdapter interface so consumers (CLI, Vite plugin,
 * Cloudflare Worker, MCP server) always program against the interface,
 * never a concrete class. A future @nml/compiler-wasm package will export
 * a WasmCompiler satisfying the same interface.
 */

import { buildAst, buildAstWithState, renderVariables, NMLParserError, findComponentRootNode, parseLineRaw, isTruthy, postProcessConditionalsPass, type StateMap, type BuildAstResult, type NMLDiagnostic } from "./parser.js";
import { generateHtml, type RenderOptions } from "./renderer.js";
import type { ASTNode, ComponentMap, GlobalStyles } from "./parser.js";

// ---------------------------------------------------------------------------
// Public interface contract
// ---------------------------------------------------------------------------

export interface CompilerAdapter {
  /**
   * Compile a raw NML string to an HTML string.
   * Returns a Promise — async to support @include directives that read
   * files from the filesystem, Cloudflare R2, D1, or in-memory stores.
   *
   * @param input   - Raw NML source
   * @param context - Optional template variable context
   * @param options - Optional components, global styles, readFile, basePath
   */
  render(
    input: string,
    context?: Record<string, unknown>,
    options?: CompileOptions
  ): Promise<string>;
}

export interface CompileOptions {
  components?: ComponentMap;
  globalStyles?: GlobalStyles;
  /** Async function to read included files. Required when NML uses @include. */
  readFile?: (path: string) => Promise<string>;
  /** Absolute path of the NML file being rendered — resolves relative @include paths. */
  basePath?: string;
  /** Embedded includes table (resolved path → partial source); consulted before readFile. */
  includes?: Record<string, string>;
  /** Called once per non-fatal diagnostic (e.g. raw HTML where NML syntax is expected). */
  onWarning?: (warning: NMLDiagnostic) => void;
}

// ---------------------------------------------------------------------------
// Default TypeScript engine
// ---------------------------------------------------------------------------

class TSCompiler implements CompilerAdapter {
  async render(
    input: string,
    context: Record<string, unknown> = {},
    options: CompileOptions = {}
  ): Promise<string> {
    const components: ComponentMap = options.components ?? {};
    const globalStyles: GlobalStyles = options.globalStyles ?? {};

    const renderOpts: RenderOptions = {
      readFile: options.readFile,
      basePath: options.basePath,
      includes: options.includes,
    };

    const { ast, state, warnings } = buildAstWithState(input, { components, globalStyles });
    if (options.onWarning) for (const w of warnings) options.onWarning(w);
    // Declared @state seeds the render context; explicit context passed to
    // render() wins on name collision (see docs/templating.md).
    const effectiveContext = seedStateContext(state, context);
    let html = await generateHtml(ast, 0, effectiveContext, renderOpts);

    // SSR state payload — the contract the future client runtime consumes.
    // Files with no @state render byte-identical to before (no script tag).
    if (Object.keys(state).length > 0) {
      const script = `<script type="application/json" data-nml-state>${buildStatePayload(state, context)}</script>`;
      if (html.includes("</body>")) {
        html = html.replace("</body>", `${script}\n</body>`);
      } else {
        html += `\n${script}`;
      }
    }

    // Inject scoped styles if any are present
    if (Object.keys(globalStyles).length > 0) {
      const usedScopeIds = collectScopeIds(ast);
      const usedStyles: string[] = [];
      for (const sid of usedScopeIds) {
        if (sid in globalStyles) {
          usedStyles.push(globalStyles[sid]);
        }
      }
      if (usedStyles.length > 0) {
        const styleTag = `<style data-nml-scoped-styles>\n${usedStyles.join("\n")}\n</style>`;
        if (html.includes("</head>")) {
          html = html.replace("</head>", `${styleTag}\n</head>`);
        } else {
          html = styleTag + "\n" + html;
        }
      }
    }

    return html;
  }
}

/**
 * Merge declared @state initial values under the explicit render context.
 * Explicit context wins on name collision; an explicit `undefined` does not
 * shadow an initial value.
 */
function seedStateContext(
  state: StateMap,
  context: Record<string, unknown>
): Record<string, unknown> {
  const seeded: Record<string, unknown> = { ...state };
  for (const [key, value] of Object.entries(context)) {
    if (value !== undefined) seeded[key] = value;
  }
  return seeded;
}

/**
 * Serialise the effective initial state (context overrides applied) for the
 * SSR payload. `<` is escaped so a state string value can never break out of
 * the <script> block. Falls back to the declared initial values if an
 * explicit context override is not JSON-serialisable.
 */
function buildStatePayload(
  state: StateMap,
  context: Record<string, unknown>
): string {
  const effective: Record<string, unknown> = {};
  for (const [name, initial] of Object.entries(state)) {
    effective[name] = name in context && context[name] !== undefined ? context[name] : initial;
  }
  const escape = (json: string): string => json.replace(/</g, "\\u003c");
  try {
    return escape(JSON.stringify(effective));
  } catch {
    return escape(JSON.stringify(state));
  }
}

/**
 * Lint path: parse `source` and return its non-fatal diagnostics. Hard errors
 * (bad indentation, single-brace interpolation, …) are thrown as
 * NMLParserError, exactly as compilation would.
 */
export function getDiagnostics(source: string): NMLDiagnostic[] {
  return buildAstWithState(source).warnings;
}

function collectScopeIds(nodes: ASTNode[]): Set<string> {
  const ids = new Set<string>();
  function walk(items: ASTNode[]) {
    for (const n of items) {
      for (const k of Object.keys(n.attributes)) {
        if (k.startsWith("nml-c-")) ids.add(k);
      }
      if (n.children.length > 0) walk(n.children);
    }
  }
  walk(nodes);
  return ids;
}

// ---------------------------------------------------------------------------
// Build stats (nml-stats.json, format version 1)
// ---------------------------------------------------------------------------

export interface StatsCounts {
  state: number;
  actions: number;
  each: number;
  if: number;
  includes: number;
}

export interface FileStats {
  path: string;
  sourceBytes: number;
  sourceLines: number;
  counts: StatsCounts;
  seedBytes: number;
  htmlBytes: number;
  moduleBytes: number;
  compileMs: number;
}

export interface StatsFile {
  version: 1;
  files: FileStats[];
  totals: {
    files: number;
    sourceBytes: number;
    sourceLines: number;
    seedBytes: number;
    htmlBytes: number;
    moduleBytes: number;
    counts: StatsCounts;
  };
}

const byteLength = (s: string): number => new TextEncoder().encode(s).length;

function emptyCounts(): StatsCounts {
  return { state: 0, actions: 0, each: 0, if: 0, includes: 0 };
}

/**
 * Compute one file's build stats from source. Parses once; counts come from
 * the AST. `opts.html` is the already-rendered HTML (htmlBytes is 0 when
 * omitted — no render happens here). moduleBytes is left 0 for the caller
 * (the Vite plugin) to fill in.
 */
export function computeFileStats(
  source: string,
  opts: { path?: string; html?: string } = {}
): FileStats {
  const t0 = performance.now();
  const { ast, state } = buildAstWithState(source);
  const counts = emptyCounts();
  counts.state = Object.keys(state).length;

  const walk = (nodes: ASTNode[]): void => {
    for (const n of nodes) {
      if (n.element === "@each") counts.each++;
      else if (n.element === "@if") counts.if++;
      else if (n.element === "@include") counts.includes++;
      for (const [key, value] of Object.entries(n.attributes)) {
        if (key.startsWith("on") && key.length > 2 && typeof value === "string") counts.actions++;
      }
      // on:* handlers translated to state actions no longer carry their on* key
      if (typeof n.attributes["data-nml-action"] === "string") counts.actions++;
      walk(n.children);
      if (n.elseBranch) walk(n.elseBranch);
      if (n.elseifBranch) walk(n.elseifBranch);
    }
  };
  walk(ast);

  const seedBytes = counts.state > 0 ? byteLength(buildStatePayload(state, {})) : 0;
  const compileMs = performance.now() - t0;

  return {
    path: opts.path ?? "",
    sourceBytes: byteLength(source),
    sourceLines: source === "" ? 0 : source.split("\n").length - (source.endsWith("\n") ? 1 : 0),
    counts,
    seedBytes,
    htmlBytes: opts.html !== undefined ? byteLength(opts.html) : 0,
    moduleBytes: 0,
    compileMs,
  };
}

/** Assemble the nml-stats.json document: files sorted by path, totals summed exactly. */
export function buildStatsFile(files: FileStats[]): StatsFile {
  const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const totals: StatsFile["totals"] = {
    files: sorted.length,
    sourceBytes: 0,
    sourceLines: 0,
    seedBytes: 0,
    htmlBytes: 0,
    moduleBytes: 0,
    counts: emptyCounts(),
  };
  for (const f of sorted) {
    totals.sourceBytes += f.sourceBytes;
    totals.sourceLines += f.sourceLines;
    totals.seedBytes += f.seedBytes;
    totals.htmlBytes += f.htmlBytes;
    totals.moduleBytes += f.moduleBytes;
    for (const k of Object.keys(totals.counts) as Array<keyof StatsCounts>) totals.counts[k] += f.counts[k];
  }
  return { version: 1, files: sorted, totals };
}

// ---------------------------------------------------------------------------
// Singleton default export — V8-optimised TS engine
// ---------------------------------------------------------------------------

export const nmlCompiler: CompilerAdapter = new TSCompiler();

// ---------------------------------------------------------------------------
// Re-exports for advanced consumers
// ---------------------------------------------------------------------------

export { buildAst, buildAstWithState, generateHtml, renderVariables, NMLParserError, findComponentRootNode, parseLineRaw, isTruthy, postProcessConditionalsPass };
export type { RenderOptions };
export type { ASTNode, ComponentMap, GlobalStyles, StateMap, BuildAstResult, NMLDiagnostic };
export { NMLLexerError } from "./lexer.js";
export type { SourceLocation, Token, TokenKind } from "./lexer.js";
