import { describe, it, expect } from "vitest";
import { buildAst, nmlCompiler, NMLParserError } from "../src/index.js";

const tree = (indent: string) =>
  ["div", `${indent}ul`, `${indent}${indent}li("one")`, `${indent}${indent}li("two")`, `${indent}p("after")`].join("\n");

describe("indent unit inference", () => {
  for (const [name, unit] of [["2 spaces", "  "], ["4 spaces", "    "], ["a tab", "\t"]] as const) {
    it(`compiles a file indented with ${name}`, async () => {
      const html = await nmlCompiler.render(tree(unit));
      expect(html).toContain("<li>one</li>");
      expect(html).toContain("<p>after</p>");
    });

    it(`produces the same AST shape for ${name} as for 4 spaces`, () => {
      const shape = (ast: ReturnType<typeof buildAst>): unknown =>
        ast.map((n) => [n.element, n.content, shape(n.children)]);
      expect(shape(buildAst(tree(unit)))).toEqual(shape(buildAst(tree("    "))));
    });
  }

  it("keeps relative indentation inside multiline blocks (2-space file)", async () => {
    const html = await nmlCompiler.render("div\n  style:\n    .a {\n      color: red;\n    }");
    expect(html).toContain(".a {");
    expect(html).toContain("  color: red;");
  });

  it("the unit is set by the first indented line, not by a later one", () => {
    expect(() => buildAst("div\n  p\n    span\n  p")).not.toThrow();
  });

  it("mixed indent errors name the established unit (2 spaces, 3 used)", () => {
    const src = ["div", "  p", "    span", "  p", "   b"].join("\n");
    try {
      buildAst(src);
      expect.fail("should have thrown");
    } catch (e) {
      expect(e).toBeInstanceOf(NMLParserError);
      expect((e as NMLParserError).message).toContain("this file indents with 2 spaces");
      expect((e as NMLParserError).message).toContain("line 5 uses 3 spaces");
      expect((e as NMLParserError).loc.line).toBe(5);
    }
  });

  it("a 2-space file with a 4-space-only step (odd multiple) still works; a tab in it errors", () => {
    expect(() => buildAst("div\n  p\n\tspan")).toThrow(/this file indents with 2 spaces.*line 3 uses 1 tab/);
  });

  it("spaces in a tab file error naming the tab", () => {
    expect(() => buildAst("div\n\tp\n  span")).toThrow(/this file indents with 1 tab.*line 3 uses 2 spaces/);
  });

  it("mixed tabs and spaces on one line are rejected", () => {
    expect(() => buildAst("div\n\t p")).toThrow(/cannot infer the indent unit from a mix of tabs and spaces/);
  });

  it("a first indented line that is not 2, 4 or a tab errors", () => {
    expect(() => buildAst("div\n   p")).toThrow(/cannot infer the indent unit from 3 spaces/);
  });

  it("comments and blank lines do not establish the unit", () => {
    expect(() => buildAst("div\n      // odd comment\n\n  p")).not.toThrow();
  });

  it("jumping two levels is still 'too deep'", () => {
    expect(() => buildAst("div\n  p\n      span")).toThrow(/too deep/);
  });
});
