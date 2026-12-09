/**
 * NML Lexer
 * Tokenizes raw NML source text into a stream of typed tokens,
 * each carrying precise source location (line, column) for error
 * reporting and Vite overlay / MCP diagnostics.
 */

import { IndentTracker } from "./indent.js";

export interface SourceLocation {
  line: number;   // 1-based
  column: number; // 0-based
}

export type TokenKind =
  | "INDENT"        // significant leading whitespace level
  | "ELEMENT"       // tag name, @define, @slot, @style, @ComponentName, |
  | "ATTR_CHAIN"    // .attr("val") or .boolAttr raw segment
  | "MULTILINE_START" // element ends with ':'
  | "MULTILINE_LINE"  // content line inside a multiline block
  | "COMMENT"       // // ...
  | "BLANK"         // empty line
  | "EOF";

export interface Token {
  kind: TokenKind;
  value: string;
  loc: SourceLocation;
  /** For INDENT tokens: indentation level (0-based, each level = one indent unit) */
  level?: number;
}

/**
 * Tokenize NML source into a flat array of line-level tokens.
 * Each "line" of NML produces at most one primary token; multiline
 * blocks consume multiple raw lines and emit MULTILINE_LINE tokens
 * for each.
 */
export function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  const rawLines = source.split("\n");
  const indent = new IndentTracker((message, line) => new NMLLexerError(message, { line, column: 0 }));
  let lineIdx = 0; // 0-based index into rawLines

  while (lineIdx < rawLines.length) {
    const rawLine = rawLines[lineIdx];
    const currentLine = lineIdx + 1; // 1-based
    const stripped = rawLine.trimEnd();

    // Blank line
    if (stripped.trim() === "") {
      tokens.push({ kind: "BLANK", value: "", loc: { line: currentLine, column: 0 } });
      lineIdx++;
      continue;
    }

    // Comment
    if (stripped.trimStart().startsWith("//")) {
      const col = stripped.length - stripped.trimStart().length;
      tokens.push({ kind: "COMMENT", value: stripped.trimStart(), loc: { line: currentLine, column: col } });
      lineIdx++;
      continue;
    }

    // Measure indentation (the first indented line establishes the unit)
    const content = stripped.trimStart();
    const leading = stripped.slice(0, stripped.length - content.length);
    const { level, width: leadingSpaces } = indent.measure(leading, currentLine);

    // Check if this line is a multiline trigger (ends with ':' outside quotes)
    const isMultilineTrigger = isLineMultilineTrigger(content);

    // Emit INDENT + ELEMENT token for this line
    tokens.push({
      kind: "INDENT",
      value: "",
      level,
      loc: { line: currentLine, column: 0 },
    });
    tokens.push({
      kind: isMultilineTrigger ? "MULTILINE_START" : "ELEMENT",
      value: content,
      loc: { line: currentLine, column: leadingSpaces },
    });

    lineIdx++;

    // If multiline, consume subsequent indented lines
    if (isMultilineTrigger) {
      while (lineIdx < rawLines.length) {
        const mlRaw = rawLines[lineIdx];
        const mlLine = lineIdx + 1;
        const mlStripped = mlRaw.trimEnd();

        // Blank lines are part of the block
        if (mlStripped.trim() === "") {
          tokens.push({ kind: "MULTILINE_LINE", value: "", loc: { line: mlLine, column: 0 } });
          lineIdx++;
          continue;
        }

        const mlLeading = mlStripped.slice(0, mlStripped.length - mlStripped.trimStart().length);

        // The block's first content line may be the file's first indented line
        if (indent.unit === null) {
          if (mlLeading === "") break;
          indent.measure(mlLeading, mlLine);
        }
        const blockStartWidth = (level + 1) * indent.unit!.length;
        const mlSpaces = mlLeading.length;

        // Block ends when indentation returns to block level or less
        if (mlSpaces < blockStartWidth) {
          break;
        }

        // Validate indentation within block
        indent.measure(mlLeading, mlLine);

        // Relative indent (strip the block-start indentation)
        const mlContent = mlLeading.slice(blockStartWidth) + mlStripped.trimStart();

        tokens.push({
          kind: "MULTILINE_LINE",
          value: mlContent,
          loc: { line: mlLine, column: mlSpaces },
        });
        lineIdx++;
      }
    }
  }

  tokens.push({ kind: "EOF", value: "", loc: { line: rawLines.length + 1, column: 0 } });
  return tokens;
}

/**
 * Returns true if the NML line (already stripped of indent) ends with ':'
 * outside of any quoted string — indicating a multiline content block.
 */
function isLineMultilineTrigger(content: string): boolean {
  let inQuote = false;
  let quoteChar = "";
  let i = 0;

  // Strip trailing whitespace before checking
  const trimmed = content.trimEnd();

  while (i < trimmed.length) {
    const ch = trimmed[i];
    if (inQuote) {
      if (ch === quoteChar) inQuote = false;
    } else {
      if (ch === '"' || ch === "'") {
        inQuote = true;
        quoteChar = ch;
      }
    }
    i++;
  }

  return !inQuote && trimmed.endsWith(":");
}

export class NMLLexerError extends Error {
  loc: SourceLocation;
  constructor(message: string, loc: SourceLocation) {
    super(message);
    this.name = "NMLLexerError";
    this.loc = loc;
  }
}
