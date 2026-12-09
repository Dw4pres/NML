import { describe, it, expect } from "vitest";
import { readFile } from "fs/promises";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { buildAst, generateHtml as serverGenerateHtml, nmlCompiler } from "../src/index.js";
import { generateHtml as clientGenerateHtml, buildAst as clientBuildAst } from "../src/client.js";

const table = {
  "/app/views/partials/card.nml": 'article\n    h2("{{title}}")\n    @include("deep.nml")',
  "/app/views/partials/deep.nml": 'span("deep")',
};
const entry = '@include("partials/card.nml")';

describe("embedded includes table", () => {
  it("client entry resolves nested includes from the table with no readFile", async () => {
    const html = await clientGenerateHtml(clientBuildAst(entry), 0, { title: "Hi" }, { basePath: "/app/views/index.nml", includes: table });
    expect(html).toContain("<h2>Hi</h2>");
    expect(html).toContain("<span>deep</span>");
  });

  it("the server renderer uses the table too, without a readFile", async () => {
    const html = await serverGenerateHtml(buildAst(entry), 0, { title: "Hi" }, { basePath: "/app/views/index.nml", includes: table });
    expect(html).toContain("<span>deep</span>");
  });

  it("nmlCompiler.render accepts includes", async () => {
    const html = await nmlCompiler.render(entry, { title: "Hi" }, { basePath: "/app/views/index.nml", includes: table });
    expect(html).toContain("<h2>Hi</h2>");
  });

  it("a path missing from the table gives a table error, never a readFile requirement, on the client entry", async () => {
    const err = await clientGenerateHtml(clientBuildAst('@include("nope.nml")'), 0, {}, { basePath: "/app/x.nml", includes: table }).catch((e) => e);
    expect(err.message).toContain("embedded includes table");
    expect(err.message).toContain("/app/nope.nml");
    expect(err.message).not.toMatch(/readFile/);
  });

  it("the server renderer keeps its readFile contract (option works; missing option errors as before)", async () => {
    const html = await nmlCompiler.render('@include("a.nml")', {}, { basePath: "/x/y.nml", readFile: async (p) => `p("${p}")` });
    expect(html).toContain("/x/a.nml");
    await expect(nmlCompiler.render('@include("a.nml")')).rejects.toThrow(/requires a readFile option/);
  });

  it("the client entry module graph never mentions readFile", async () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    for (const f of ["client.ts", "render-core.ts", "parser.ts", "lexer.ts", "indent.ts"]) {
      const src = strip(await readFile(join(here, "..", "src", f), "utf-8"));
      const code = f === "render-core.ts" ? src.replace(/readFile\?: \(path: string\) => Promise<string>;/, "") : src;
      expect(code, f).not.toMatch(/requires a readFile|readFile\(/);
    }
  });
});
