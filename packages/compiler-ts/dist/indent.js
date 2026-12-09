/**
 * Indentation unit inference, shared by the lexer and the parser.
 *
 * The first indented line of a file establishes the unit for the whole file:
 * 2 spaces, 4 spaces, or a single tab. Every later indented line must be a
 * whole number of that unit; anything else is an error naming the unit the
 * file established.
 */
function describe(leading) {
    if (/^ +$/.test(leading))
        return `${leading.length} space${leading.length === 1 ? "" : "s"}`;
    if (/^\t+$/.test(leading))
        return `${leading.length} tab${leading.length === 1 ? "" : "s"}`;
    return "a mix of tabs and spaces";
}
function describeUnit(unit) {
    return unit === "\t" ? "1 tab" : `${unit.length} spaces`;
}
export class IndentTracker {
    makeError;
    /** The established unit ("  ", "    " or "\t"), or null until the first indented line. */
    unit = null;
    unitLine = 0;
    constructor(makeError) {
        this.makeError = makeError;
    }
    /** Measure one line's leading whitespace, establishing the unit on first use. */
    measure(leading, line) {
        if (leading === "")
            return { level: 0, width: 0 };
        if (this.unit === null)
            this.establish(leading, line);
        const unit = this.unit;
        if (leading.length % unit.length !== 0 || leading !== unit.repeat(leading.length / unit.length)) {
            throw this.makeError(`Indentation error on line ${line}: this file indents with ${describeUnit(unit)} (set on line ${this.unitLine}); ` +
                `line ${line} uses ${describe(leading)}. Use a whole number of ${describeUnit(unit)} per nesting level.`, line);
        }
        return { level: leading.length / unit.length, width: leading.length };
    }
    establish(leading, line) {
        if (/^\t+$/.test(leading)) {
            this.unit = "\t";
        }
        else if (/^ +$/.test(leading) && leading.length === 2) {
            this.unit = "  ";
        }
        else if (/^ +$/.test(leading) && leading.length % 4 === 0) {
            this.unit = "    ";
        }
        else {
            throw this.makeError(`Indentation error on line ${line}: cannot infer the indent unit from ${describe(leading)}. ` +
                `The first indented line sets the unit for the whole file: use 2 spaces, 4 spaces, or a tab (not a mix).`, line);
        }
        this.unitLine = line;
    }
}
//# sourceMappingURL=indent.js.map