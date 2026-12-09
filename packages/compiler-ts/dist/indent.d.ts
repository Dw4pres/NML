/**
 * Indentation unit inference, shared by the lexer and the parser.
 *
 * The first indented line of a file establishes the unit for the whole file:
 * 2 spaces, 4 spaces, or a single tab. Every later indented line must be a
 * whole number of that unit; anything else is an error naming the unit the
 * file established.
 */
export type IndentErrorFactory = (message: string, line: number) => Error;
export interface IndentMeasure {
    /** Nesting level: leading whitespace divided by the file's indent unit. */
    level: number;
    /** Width of the leading whitespace in characters. */
    width: number;
}
export declare class IndentTracker {
    private readonly makeError;
    /** The established unit ("  ", "    " or "\t"), or null until the first indented line. */
    unit: string | null;
    private unitLine;
    constructor(makeError: IndentErrorFactory);
    /** Measure one line's leading whitespace, establishing the unit on first use. */
    measure(leading: string, line: number): IndentMeasure;
    private establish;
}
//# sourceMappingURL=indent.d.ts.map