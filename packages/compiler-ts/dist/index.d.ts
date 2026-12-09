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
    render(input: string, context?: Record<string, unknown>, options?: CompileOptions): Promise<string>;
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
/**
 * Lint path: parse `source` and return its non-fatal diagnostics. Hard errors
 * (bad indentation, single-brace interpolation, …) are thrown as
 * NMLParserError, exactly as compilation would.
 */
export declare function getDiagnostics(source: string): NMLDiagnostic[];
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
/**
 * Compute one file's build stats from source. Parses once; counts come from
 * the AST. `opts.html` is the already-rendered HTML (htmlBytes is 0 when
 * omitted — no render happens here). moduleBytes is left 0 for the caller
 * (the Vite plugin) to fill in.
 */
export declare function computeFileStats(source: string, opts?: {
    path?: string;
    html?: string;
}): FileStats;
/** Assemble the nml-stats.json document: files sorted by path, totals summed exactly. */
export declare function buildStatsFile(files: FileStats[]): StatsFile;
export declare const nmlCompiler: CompilerAdapter;
export { buildAst, buildAstWithState, generateHtml, renderVariables, NMLParserError, findComponentRootNode, parseLineRaw, isTruthy, postProcessConditionalsPass };
export type { RenderOptions };
export type { ASTNode, ComponentMap, GlobalStyles, StateMap, BuildAstResult, NMLDiagnostic };
export { NMLLexerError } from "./lexer.js";
export type { SourceLocation, Token, TokenKind } from "./lexer.js";
//# sourceMappingURL=index.d.ts.map