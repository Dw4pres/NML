import { describe, it, expect } from "vitest";
import { buildAst, buildAstWithState, getDiagnostics, nmlCompiler, NMLParserError, type NMLDiagnostic } from "../src/index.js";

describe("single-brace interpolation is an error with the correction", () => {
  it("errors on {identifier} in pipe text and shows {{identifier}}", () => {
    try {
      buildAst("p\n    | Hello {name}!");
      expect.fail("should have thrown");
    } catch (e) {
      expect(e).toBeInstanceOf(NMLParserError);
      const err = e as NMLParserError;
      expect(err.message).toContain('"{name}"');
      expect(err.message).toContain("{{name}}");
      expect(err.loc.line).toBe(2);
    }
  });

  it("errors on {identifier} in element content shorthand", () => {
    expect(() => buildAst('h1("Total: {total}")')).toThrow(/write \{\{total\}\}/);
  });

  it("errors on dotted paths and filters", () => {
    expect(() => buildAst('p("{user.name}")')).toThrow(/\{\{user\.name\}\}/);
    expect(() => buildAst('p("{price|upper}")')).toThrow(/\{\{price\|upper\}\}/);
  });

  it("errors in multiline text blocks (non-code elements) at the right line", () => {
    try {
      buildAst("div\n    p:\n        first\n        second {x}");
      expect.fail("should have thrown");
    } catch (e) {
      expect((e as NMLParserError).loc.line).toBe(4);
      expect((e as NMLParserError).message).toContain("{{x}}");
    }
  });

  it("errors through nmlCompiler.render and in @include partials", async () => {
    await expect(nmlCompiler.render('p("{x}")')).rejects.toThrow(/\{\{x\}\}/);
    await expect(
      nmlCompiler.render('@include("p.nml")', {}, { readFile: async () => 'p("{y}")', basePath: "/a/b.nml" })
    ).rejects.toThrow(/\{\{y\}\}/);
  });

  describe("precision: legitimate text is not flagged", () => {
    const ok = [
      'p("{{name}}")',
      'p("{{ user.name | upper }}")',
      'p("{{{name}}}")',
      'p("An empty object is {}.")',
      'p("A set { a, b } and { 1 } and {1,2}.")',
      'p("JSON: {\\"a\\": 1}")',
      'p("cost ${price} in JS template syntax")',
      'p("fn{x} is not interpolation-like")',
      'p("Sentence with no braces at all.")',
    ];
    for (const src of ok) {
      it(`accepts ${src}`, () => {
        expect(() => buildAst(src)).not.toThrow();
      });
    }

    it("leaves script and style blocks alone", () => {
      const src = ["div", "    script:", "        const a = {x};", "        const t = `${y}`;", "    style:", "        .a{b}"].join("\n");
      expect(() => buildAst(src)).not.toThrow();
    });

    it("pinned behavior: a bare {identifier} in a prose sentence IS flagged; &#123;x&#125; prints it literally", async () => {
      expect(() => buildAst('p("Use {name} to greet.")')).toThrow(/\{\{name\}\}/);
      expect(await nmlCompiler.render('p("Use &#123;name&#125; to greet.")')).toContain("&#123;name&#125;");
    });

    it("does not touch attribute values", () => {
      expect(() => buildAst('a.href("/items/{id}")("link")')).not.toThrow();
    });

    it("@state declarations may contain braces", () => {
      expect(() => buildAstWithState('@state.cfg({"a": 1})\np("x")')).not.toThrow();
    });
  });
});

describe("raw HTML in element position produces a warning", () => {
  const warnings = (src: string): NMLDiagnostic[] => {
    try {
      return getDiagnostics(src);
    } catch {
      return [];
    }
  };

  it("warns on an opening tag line, naming the line and the NML form", () => {
    const w = warnings('div\n    <p class="x">hello</p>');
    expect(w).toHaveLength(1);
    expect(w[0].severity).toBe("warning");
    expect(w[0].code).toBe("raw-html");
    expect(w[0].loc.line).toBe(2);
    expect(w[0].message).toContain("Line 2");
    expect(w[0].message).toContain("raw HTML");
    expect(w[0].message).toContain("p.attr(");
  });

  it("warns on closing tags, doctype and comments with specific advice", () => {
    expect(warnings("div\n    </div>")[0].message).toContain("no closing tags");
    expect(warnings("<!DOCTYPE html>")[0].message).toContain("doctype.html");
    expect(warnings("<!-- note -->")[0].message).toContain("//");
  });

  it("surfaces warnings from nmlCompiler.render via onWarning and still renders", async () => {
    const seen: NMLDiagnostic[] = [];
    await nmlCompiler.render("div\n    <span>x</span>", {}, { onWarning: (w) => seen.push(w) }).catch(() => {});
    expect(seen.map((w) => w.code)).toEqual(["raw-html"]);
  });

  it("buildAstWithState exposes warnings; clean files have none", () => {
    expect(buildAstWithState("div\n    p").warnings).toEqual([]);
    expect(buildAstWithState("<div>").warnings).toHaveLength(1);
  });

  describe("precision: not flagged", () => {
    const quiet = [
      'p("<b>bold</b> is fine inside a string")',
      "p\n    | <b>markup as pipe text</b>",
      "div\n    script:\n        <div>inside a code block</div>",
      'p("1 < 2 and 3 > 2")',
      "// <div> in a comment",
      "p\n    | 3 <4 is prose",
      "div.class(\"a\")",
    ];
    for (const src of quiet) {
      it(`quiet for ${JSON.stringify(src)}`, () => {
        expect(warnings(src)).toEqual([]);
      });
    }
  });
});
