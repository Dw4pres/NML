/**
 * NML Renderer (server entry)
 * Wraps the render core with a readFile-backed @include loader. Embedded
 * `includes` entries still win, so server code may pre-seed partials too.
 *
 * generateHtml is async to support @include directives which may
 * read files from the filesystem, Cloudflare R2, D1, or memory.
 */

import { NMLParserError, type ASTNode } from "./parser.js";
import { renderCore, type RenderOptions } from "./render-core.js";

export type { RenderOptions };

export function generateHtml(
  ast: ASTNode[],
  indentLevel = 0,
  context: Record<string, unknown> = {},
  opts: RenderOptions = {}
): Promise<string> {
  if (opts._readInclude) return renderCore(ast, indentLevel, context, opts);
  const { readFile } = opts;
  return renderCore(ast, indentLevel, context, {
    ...opts,
    _readInclude: async (relativePath, absolutePath, node) => {
      if (!readFile) {
        throw new NMLParserError(
          `@include("${relativePath}") requires a readFile option — pass it via CompilerAdapter.render() or nmlCompiler.render()`,
          node.loc
        );
      }
      try {
        return await readFile(absolutePath);
      } catch {
        throw new NMLParserError(
          `@include: cannot read file "${relativePath}" (resolved to "${absolutePath}")`,
          node.loc
        );
      }
    },
  });
}
