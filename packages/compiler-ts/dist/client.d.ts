/**
 * @nml-lang/compiler-ts/client — browser-safe entry.
 *
 * Same parser and renderer as the main entry, minus the readFile-backed
 * @include loader: partials are resolved from the embedded `includes` table
 * (RenderOptions.includes) that the Vite plugin generates at build time. A
 * bundle built from this entry cannot ask for a readFile option at runtime.
 */
export { buildAst, buildAstWithState, renderVariables, NMLParserError } from "./parser.js";
export { renderCore as generateHtml } from "./render-core.js";
export type { RenderOptions } from "./render-core.js";
export type { ASTNode, StateMap, BuildAstResult, NMLDiagnostic } from "./parser.js";
//# sourceMappingURL=client.d.ts.map