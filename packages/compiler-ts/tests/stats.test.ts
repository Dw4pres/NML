import { describe, it, expect } from "vitest";
import { computeFileStats, buildStatsFile, type FileStats } from "../src/index.js";

const STATELESS = `div
    @if(show)
        p | yes
    @else
        p | no
    @endif
    ul
        @each(items as item)
            li | {{ item }}
        @endeach
`;

const STATEFUL = `@state.count(0)
@state.label("hi")
div
    button.on:click("count++") | Add
    button.on:click("alert(1)") | Other
    p | {{ count }}
`;

const INCLUDING = `div
    @include("partials/header.nml")
    @if(a)
        @include("partials/nav.nml")
    @endif
    @include("partials/footer.nml")
`;

describe("computeFileStats", () => {
  it("stateless file: all counts 0 except directives used", () => {
    const s = computeFileStats(STATELESS, { path: "views/a.nml" });
    expect(s.path).toBe("views/a.nml");
    expect(s.sourceBytes).toBe(Buffer.byteLength(STATELESS));
    expect(s.sourceLines).toBe(10);
    expect(s.counts).toEqual({ state: 0, actions: 0, each: 1, if: 1, includes: 0 });
    expect(s.seedBytes).toBe(0);
    expect(s.htmlBytes).toBe(0);
    expect(s.moduleBytes).toBe(0);
    expect(typeof s.compileMs).toBe("number");
  });

  it("stateful file: state, actions, seed of known size", () => {
    const s = computeFileStats(STATEFUL, { path: "views/b.nml", html: "<div>é</div>" });
    expect(s.sourceLines).toBe(6);
    expect(s.counts).toEqual({ state: 2, actions: 2, each: 0, if: 0, includes: 0 });
    // {"count":0,"label":"hi"} = 24 bytes
    expect(s.seedBytes).toBe(24);
    // "é" is 2 bytes: 11 chars + 1 extra byte
    expect(s.htmlBytes).toBe(Buffer.byteLength("<div>é</div>"));
    expect(s.htmlBytes).toBe(13);
  });

  it("seed bytes count escaped payload and multibyte content", () => {
    const s = computeFileStats('@state.t("<é>")\np | x');
    // {"t":"\u003cé>"} = 8 + 6 + 2 + 1... verify against the payload itself
    expect(s.seedBytes).toBe(Buffer.byteLength('{"t":"\\u003cé>"}'));
  });

  it("file with @includes counts directives, not transitive content", () => {
    const s = computeFileStats(INCLUDING);
    expect(s.counts).toEqual({ state: 0, actions: 0, each: 0, if: 1, includes: 3 });
  });

  it("counts @if once per chain head (@elseif/@else not counted; source form is @else if)", () => {
    const s = computeFileStats("@if(a)\n    p | a\n@else if(b)\n    p | b\n@else\n    p | c\n@endif");
    expect(s.counts.if).toBe(1);
  });

  it("counts nested directives inside else branches", () => {
    const s = computeFileStats("@if(a)\n    p | a\n@else\n    @if(b)\n        p | b\n    @endif\n@endif");
    expect(s.counts.if).toBe(2);
  });

  it("totals equal the sum of files, files sorted by path", () => {
    const files: FileStats[] = [
      computeFileStats(STATEFUL, { path: "views/z.nml", html: "<p>x</p>" }),
      computeFileStats(STATELESS, { path: "views/a.nml" }),
      computeFileStats(INCLUDING, { path: "views/m.nml" }),
    ];
    files[0].moduleBytes = 100;
    files[1].moduleBytes = 50;
    const doc = buildStatsFile(files);
    expect(doc.version).toBe(1);
    expect(doc.files.map((f) => f.path)).toEqual(["views/a.nml", "views/m.nml", "views/z.nml"]);
    const sum = (k: "sourceBytes" | "sourceLines" | "seedBytes" | "htmlBytes" | "moduleBytes") =>
      doc.files.reduce((n, f) => n + f[k], 0);
    expect(doc.totals.files).toBe(3);
    for (const k of ["sourceBytes", "sourceLines", "seedBytes", "htmlBytes", "moduleBytes"] as const) {
      expect(doc.totals[k]).toBe(sum(k));
    }
    expect(doc.totals.moduleBytes).toBe(150);
    expect(doc.totals.counts).toEqual({ state: 2, actions: 2, each: 1, if: 2, includes: 3 });
  });

  it("empty totals", () => {
    const doc = buildStatsFile([]);
    expect(doc.totals.files).toBe(0);
    expect(doc.totals.counts.state).toBe(0);
  });

  it("propagates parser errors", () => {
    expect(() => computeFileStats("@if(a)\n    p | x")).toThrow(/Missing @endif/);
  });
});
