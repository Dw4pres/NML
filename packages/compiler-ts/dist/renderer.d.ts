/**
 * NML Renderer (server entry)
 * Wraps the render core with a readFile-backed @include loader. Embedded
 * `includes` entries still win, so server code may pre-seed partials too.
 *
 * generateHtml is async to support @include directives which may
 * read files from the filesystem, Cloudflare R2, D1, or memory.
 */
import { type ASTNode } from "./parser.js";
import { type RenderOptions } from "./render-core.js";
export type { RenderOptions };
export declare function generateHtml(ast: ASTNode[], indentLevel?: number, context?: Record<string, unknown>, opts?: RenderOptions): Promise<string>;
//# sourceMappingURL=renderer.d.ts.map