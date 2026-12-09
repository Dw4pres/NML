/**
 * NML render core
 * Ports generate_html from nml_parse.py to TypeScript.
 * Walks the expanded AST and produces a formatted HTML string.
 *
 * @include sources come from an embedded `includes` table (client builds) or
 * from an injected `_readInclude` loader (the server renderer in renderer.ts).
 * This module never touches a filesystem API, so it is safe to bundle for the
 * browser — see client.ts.
 */
import { type ASTNode } from "./parser.js";
export interface RenderOptions {
    /** Async function to read a file by absolute path. Used for @include when no embedded `includes` entry matches. */
    readFile?: (path: string) => Promise<string>;
    /**
     * Embedded includes table: resolved include path → partial source. Resolved
     * at build time (the Vite plugin does this) so client rendering needs no
     * readFile. Consulted before readFile.
     */
    includes?: Record<string, string>;
    /** Absolute path of the file being rendered — used to resolve relative @include paths. */
    basePath?: string;
    /** Internal: loader for includes missing from the embedded table (installed by renderer.ts). */
    _readInclude?: (relativePath: string, absolutePath: string, node: ASTNode) => Promise<string>;
    /** Internal: tracks seen file paths for circular include detection. */
    _seenFiles?: Set<string>;
}
export declare function renderCore(ast: ASTNode[], indentLevel?: number, context?: Record<string, unknown>, opts?: RenderOptions): Promise<string>;
//# sourceMappingURL=render-core.d.ts.map