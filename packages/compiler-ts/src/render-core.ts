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

import { buildAst, buildAstWithState, renderVariables, isTruthy, NMLParserError, type ASTNode } from "./parser.js";

/** Minimal browser-compatible path helpers (used only by @include, never in browser). */
function dirname(p: string): string {
  const i = p.replace(/\\/g, "/").lastIndexOf("/");
  return i === -1 ? "." : p.slice(0, i);
}
function join(...parts: string[]): string {
  return parts.join("/").replace(/\/+/g, "/");
}
function resolve(...parts: string[]): string {
  const segments: string[] = [];
  for (const part of parts) {
    for (const seg of part.replace(/\\/g, "/").split("/")) {
      if (seg === "..") segments.pop();
      else if (seg !== ".") segments.push(seg);
    }
  }
  return segments.join("/");
}

const INDENT_WIDTH = 4;

const VOID_ELEMENTS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input",
  "link", "meta", "param", "source", "track", "wbr",
]);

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

export async function renderCore(
  ast: ASTNode[],
  indentLevel = 0,
  context: Record<string, unknown> = {},
  opts: RenderOptions = {}
): Promise<string> {
  let html = "";
  const indent = " ".repeat(indentLevel * INDENT_WIDTH);

  for (const node of ast) {
    // Merge node-level context (component props)
    let nodeContext = context;
    if (node.__context__) {
      nodeContext = { ...context, ...node.__context__ };
    }

    // Plain text node
    if (node.element === "__text__") {
      html += `${indent}${renderVariables(node.content, nodeContext)}\n`;
      continue;
    }

    // @include — render-time partial resolution
    if (node.element === "@include") {
      html += await resolveInclude(node, indentLevel, nodeContext, opts);
      continue;
    }

    // @each — loop directive
    if (node.element === "@each") {
      const itemsPath = node.attributes["items"] as string;
      const asName = node.attributes["as"] as string;
      const arr = resolveContextPath(itemsPath, nodeContext);
      if (Array.isArray(arr)) {
        for (const item of arr) {
          const childCtx = { ...nodeContext, [asName]: item };
          html += await renderCore(node.children, indentLevel, childCtx, opts);
        }
      }
      continue;
    }

    // @if — conditional directive
    if (node.element === "@if") {
      const condition = node.attributes["condition"] as string;
      const condVal = resolveContextPath(condition, nodeContext);
      if (isTruthy(condVal)) {
        html += await renderCore(node.children, indentLevel, nodeContext, opts);
      } else if (node.elseifBranch && node.elseifBranch.length > 0) {
        let matched = false;
        for (const elseifNode of node.elseifBranch) {
          const elseifCond = elseifNode.attributes["condition"] as string;
          const elseifCondVal = resolveContextPath(elseifCond, nodeContext);
          if (isTruthy(elseifCondVal)) {
            html += await renderCore(elseifNode.children, indentLevel, nodeContext, opts);
            matched = true;
            break;
          }
        }
        if (!matched && node.elseBranch && node.elseBranch.length > 0) {
          html += await renderCore(node.elseBranch, indentLevel, nodeContext, opts);
        }
      } else if (node.elseBranch && node.elseBranch.length > 0) {
        html += await renderCore(node.elseBranch, indentLevel, nodeContext, opts);
      }
      continue;
    }

    // Internal structural nodes — skip (defensive: @else/@endif/@endeach removed by pass;
    // @state nodes are stripped by the state pass, this is belt-and-braces)
    if (["@define", "@slot", "@style", "@state", "__comment__", "__root__", "@else", "@elseif", "@endif", "@endeach"].includes(node.element)) {
      continue;
    }

    const tag = node.element;

    // Doctype
    if (tag === "doctype") {
      const cls = node.attributes["class"];
      const clsStr = Array.isArray(cls) ? cls.join(" ") : (cls as string) ?? "";
      if (clsStr === "html") {
        html += `${indent}<!DOCTYPE html>\n`;
      }
      continue;
    }

    // Build attribute string
    let attrString = "";
    for (const [key, value] of Object.entries(node.attributes)) {
      if (key.startsWith("__")) continue; // skip internal keys
      if (value === true) {
        attrString += ` ${key}`;
      } else if (Array.isArray(value)) {
        const rendered = renderVariables(value.join(" "), nodeContext);
        attrString += ` ${key}="${rendered}"`;
      } else {
        const rendered = renderVariables(String(value), nodeContext);
        attrString += ` ${key}="${rendered}"`;
      }
    }

    html += `${indent}<${tag}${attrString}`;

    // Void elements self-close
    if (VOID_ELEMENTS.has(tag)) {
      html += ">\n";
      continue;
    }

    html += ">";

    const content = renderVariables(node.content, nodeContext);
    const children = node.children;
    const multiline = node.multiline_content;

    if (content) {
      html += content;
    } else if (children.length > 0) {
      // Inline single text child
      if (
        children.length === 1 &&
        children[0].element === "__text__"
      ) {
        html += renderVariables(children[0].content, nodeContext);
      } else {
        html += "\n";
        html += await renderCore(children, indentLevel + 1, nodeContext, opts);
        html += indent;
      }
    } else if (multiline.length > 0) {
      html += "\n";
      for (const line of multiline) {
        html += `${indent}    ${renderVariables(line, nodeContext)}\n`;
      }
      html += indent;
    }

    html += `</${tag}>\n`;
  }

  return indentLevel === 0 ? html.trimEnd() : html;
}

// ---------------------------------------------------------------------------
// @include resolution
// ---------------------------------------------------------------------------

async function resolveInclude(
  node: ASTNode,
  indentLevel: number,
  parentContext: Record<string, unknown>,
  opts: RenderOptions
): Promise<string> {
  const relativePath = node.attributes["file"] as string;
  const overridesRaw = node.attributes["overrides"] as string;

  // Resolve to absolute path
  const base = opts.basePath ? dirname(opts.basePath) : typeof process !== "undefined" ? process.cwd() : ".";
  const absolutePath = resolve(join(base, relativePath));

  // Circular include detection
  const seen = opts._seenFiles ?? new Set<string>();
  if (seen.has(absolutePath)) {
    throw new NMLParserError(
      `Circular @include detected: "${relativePath}" is already in the include stack`,
      node.loc
    );
  }

  // Read the partial source: embedded table first, then the injected loader
  let src: string;
  if (opts.includes && Object.prototype.hasOwnProperty.call(opts.includes, absolutePath)) {
    src = opts.includes[absolutePath];
  } else if (opts._readInclude) {
    src = await opts._readInclude(relativePath, absolutePath, node);
  } else {
    throw new NMLParserError(
      `@include("${relativePath}") is not in the embedded includes table (looked for "${absolutePath}"). ` +
        `Embedded: ${Object.keys(opts.includes ?? {}).join(", ") || "(none)"}.`,
      node.loc
    );
  }

  // Parse overrides: { ...parentCtx, ...overrides }
  let overrides: Record<string, unknown> = {};
  if (overridesRaw) {
    try {
      overrides = JSON.parse(overridesRaw);
    } catch {
      // Non-JSON override strings are silently ignored (may be complex expressions)
    }
  }
  // Parse and render the partial with child seen-set.
  // A partial may declare its own @state; those are defaults — the inherited
  // parent context (and any @include overrides) win on name collision, matching
  // @include's documented context-inheritance behaviour. The partial's state
  // is not re-serialised here: the SSR payload is emitted once, for the
  // top-level document, by the compiler entry point.
  const childSeen = new Set(seen);
  childSeen.add(absolutePath);

  const { ast, state: partialState } = buildAstWithState(src);
  const partialContext = { ...partialState, ...parentContext, ...overrides };
  return renderCore(ast, indentLevel, partialContext, {
    ...opts,
    basePath: absolutePath,
    _seenFiles: childSeen,
  });
}

// ---------------------------------------------------------------------------
// Context path resolver (used by @each and @if)
// ---------------------------------------------------------------------------

function resolveContextPath(path: string, context: Record<string, unknown>): unknown {
  const parts = path.split(".");
  let current: unknown = context;
  for (const part of parts) {
    if (current === null || current === undefined) return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}
