/**
 * NML MCP Server — Cloudflare Worker (Streamable HTTP at /mcp)
 *
 * Serves the same four tools as the stdio server (src/index.ts), reusing the
 * pure handlers in tools.ts. Stateless: a fresh server + transport per request.
 * Auth: `Authorization: Bearer <NML_MCP_TOKEN>`; anything else → 401.
 */

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { createLegacyMcpHandler } from "agents/mcp";
import {
  compile,
  getSyntaxRules,
  lint,
  listComponentsFromSource,
} from "./tools.js";

export interface Env {
  NML_MCP_TOKEN?: string;
}

// ---------------------------------------------------------------------------
// Tool definitions (same names/descriptions as index.ts; nml_list_components
// additionally accepts `source`)
// ---------------------------------------------------------------------------

export const TOOLS = [
  {
    name: "nml_get_syntax_rules",
    description:
      "Get the strict syntax rules and directives for the NML language. Call this before writing any NML code to prevent HTML hallucinations.",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "nml_compile",
    description:
      "Compile an NML source string to HTML. Returns the rendered HTML or a parse error with line/column.",
    inputSchema: {
      type: "object",
      properties: {
        source: {
          type: "string",
          description: "The NML source code to compile.",
        },
        context: {
          type: "object",
          description: "Optional template variable context (key → value map).",
          additionalProperties: true,
        },
      },
      required: ["source"],
    },
  },
  {
    name: "nml_lint",
    description:
      "Validate NML source syntax without producing HTML. Returns { valid: true } or a list of parse errors with line/column numbers.",
    inputSchema: {
      type: "object",
      properties: {
        source: {
          type: "string",
          description: "The NML source code to validate.",
        },
      },
      required: ["source"],
    },
  },
  {
    name: "nml_list_components",
    description:
      "Parse NML source (a components.nml file's contents) and return all @define component names with metadata: slot presence, scoped styles, and referenced template props. On the hosted server, pass `source`; `filePath` is only supported by the local stdio server.",
    inputSchema: {
      type: "object",
      properties: {
        source: {
          type: "string",
          description: "The NML source text of the components file.",
        },
        filePath: {
          type: "string",
          description:
            "Absolute path to the components.nml file (stdio server only; not supported on the hosted server).",
        },
      },
    },
  },
] as const;

// ---------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------

export function createServer(): Server {
  const server = new Server(
    { name: "nml-mcp-server", version: "2.2.0" },
    { capabilities: { tools: {} } }
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: TOOLS as unknown as (typeof TOOLS)[number][],
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    const input = (args ?? {}) as Record<string, unknown>;

    switch (name) {
      case "nml_get_syntax_rules":
        return { content: [{ type: "text", text: getSyntaxRules() }] };

      case "nml_compile": {
        const source = String(input.source ?? "");
        const context = (input.context ?? {}) as Record<string, unknown>;
        const result = await compile(source, context);
        if (result.ok) return { content: [{ type: "text", text: result.html }] };
        const loc = result.line != null ? ` (line ${result.line}, col ${result.column})` : "";
        return {
          content: [{ type: "text", text: `NML parse error${loc}: ${result.error}` }],
          isError: true,
        };
      }

      case "nml_lint": {
        const result = lint(String(input.source ?? ""));
        return {
          content: [
            {
              type: "text",
              text: result.valid
                ? "NML source is valid."
                : result.errors
                    .map((e) => `Line ${e.line}:${e.column} — ${e.message}`)
                    .join("\n"),
            },
          ],
          isError: !result.valid,
        };
      }

      case "nml_list_components": {
        if (typeof input.source !== "string") {
          return {
            content: [
              {
                type: "text",
                text: "Error: the hosted server cannot read files. Pass the file contents as `source` instead of `filePath`.",
              },
            ],
            isError: true,
          };
        }
        const result = listComponentsFromSource(input.source);
        if (!result.ok) {
          const loc = result.line != null ? ` (line ${result.line}, col ${result.column})` : "";
          return {
            content: [{ type: "text", text: `Error${loc}: ${result.error}` }],
            isError: true,
          };
        }
        if (result.components.length === 0) {
          return { content: [{ type: "text", text: "No @define components found." }] };
        }
        const text = result.components
          .map((c) => {
            const parts: string[] = [`@define.${c.name}`];
            if (c.props.length > 0) parts.push(`  props: ${c.props.join(", ")}`);
            if (c.hasSlot) parts.push("  has: @slot");
            if (c.hasStyle) parts.push("  has: @style");
            return parts.join("\n");
          })
          .join("\n\n");
        return { content: [{ type: "text", text }] };
      }

      default:
        return {
          content: [{ type: "text", text: `Unknown tool: ${name}` }],
          isError: true,
        };
    }
  });

  return server;
}

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  }
  return diff === 0;
}

export function isAuthorized(request: Request, env: Env): boolean {
  const token = env.NML_MCP_TOKEN;
  if (!token) return false; // fail closed when the secret is not configured
  const header = request.headers.get("Authorization") ?? "";
  const m = /^Bearer\s+(.+)$/i.exec(header);
  return m !== null && timingSafeEqual(m[1].trim(), token);
}

// ---------------------------------------------------------------------------
// Worker entrypoint
// ---------------------------------------------------------------------------

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    if (!isAuthorized(request, env)) {
      return new Response("Unauthorized", {
        status: 401,
        headers: { "WWW-Authenticate": 'Bearer realm="nml-mcp"' },
      });
    }
    // Stateless: new server + transport per request (no sessionIdGenerator).
    const handler = createLegacyMcpHandler(createServer(), { route: "/mcp" });
    return handler(request, env, ctx);
  },
};
