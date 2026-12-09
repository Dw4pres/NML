import { describe, it, expect } from "vitest";
import worker, { TOOLS, createServer } from "../src/worker.js";
import { listComponentsFromSource } from "../src/tools.js";

const env = { NML_MCP_TOKEN: "secret" };
const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;

async function rpc(method: string, params: unknown, token: string | null = "secret", id = 1) {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await worker.fetch(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
    }),
    env,
    ctx
  );
  return res;
}

async function body(res: Response) {
  const text = await res.text();
  const data = text.split("\n").find((l) => l.startsWith("data:"));
  return JSON.parse(data ? data.slice(5) : text);
}

describe("worker", () => {
  it("registers the four tools", async () => {
    expect(TOOLS.map((t) => t.name).sort()).toEqual(
      ["nml_compile", "nml_get_syntax_rules", "nml_lint", "nml_list_components"]
    );
    expect(createServer()).toBeDefined();
    const res = await rpc("tools/list", {});
    expect(res.status).toBe(200);
    const json = await body(res);
    expect(json.result.tools.map((t: { name: string }) => t.name).sort()).toEqual(
      ["nml_compile", "nml_get_syntax_rules", "nml_lint", "nml_list_components"]
    );
  });

  it("returns 401 without or with a wrong token", async () => {
    expect((await rpc("tools/list", {}, null)).status).toBe(401);
    expect((await rpc("tools/list", {}, "nope")).status).toBe(401);
    const res = await worker.fetch(new Request("http://localhost/mcp"), {}, ctx);
    expect(res.status).toBe(401);
  });

  it("lists components from source over HTTP and errors on filePath only", async () => {
    const ok = await body(
      await rpc("tools/call", {
        name: "nml_list_components",
        arguments: { source: "@define.Card\n    div\n        @slot" },
      })
    );
    expect(ok.result.content[0].text).toContain("@define.Card");
    const bad = await body(
      await rpc("tools/call", { name: "nml_list_components", arguments: { filePath: "/x.nml" } })
    );
    expect(bad.result.isError).toBe(true);
    expect(bad.result.content[0].text).toContain("source");
  });
});

describe("listComponentsFromSource", () => {
  it("parses components from a source string", () => {
    const r = listComponentsFromSource(
      `@define.Card\n    div.class("card")\n        h2 | {{ title }}\n        @slot`
    );
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.components).toEqual([
        { name: "Card", hasSlot: true, hasStyle: false, props: ["title"] },
      ]);
    }
  });
});
