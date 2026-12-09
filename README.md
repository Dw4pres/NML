<p align="center">
  <img src="./assets/logo.svg" alt="neat. Markup Language" width="500">
</p>

<p align="center">
  <a href="https://nml-playground.pages.dev"><img src="https://img.shields.io/badge/🎮-Try%20Playground-ff69b4" alt="Playground"></a>
  <a href="https://www.npmjs.com/package/@nml-lang/compiler-ts"><img src="https://img.shields.io/npm/v/%40nml-lang%2Fcompiler-ts?label=%40nml-lang%2Fcompiler-ts&color=000" alt="npm version"></a>
  <a href="https://www.npmjs.com/package/@nml-lang/cli"><img src="https://img.shields.io/npm/v/%40nml-lang%2Fcli?label=%40nml-lang%2Fcli&color=000" alt="npm version"></a>
  <a href="https://www.npmjs.com/package/@nml-lang/vite-plugin"><img src="https://img.shields.io/npm/v/%40nml-lang%2Fvite-plugin?label=%40nml-lang%2Fvite-plugin&color=000" alt="npm version"></a>
  <img src="https://img.shields.io/badge/runtime-Bun-f472b6" alt="Bun">
  <a href="https://deploy.workers.cloudflare.com/?url=https://github.com/Dw4pres/NML&subdirectory=packages/worker-template"><img src="https://deploy.workers.cloudflare.com/button" alt="Deploy to Cloudflare Workers"></a>
</p>

# ⚡ NML (Neat Markup Language)

**A markup language designed for agents to write and humans to audit.**

NML is a component-first markup language that compiles to clean HTML. It exists because the economics of web development flipped: the author of most new code is now an AI agent, and the human's job is to review what the agent wrote. Frameworks designed for human authors optimize for the wrong reader — they spread an app across components, hooks, stores, and build config, and charge the reviewer for reassembling it.

NML inverts that. An app is a set of `.nml` files a human can read top to bottom:

* **All state is declared at the top of the file** — no stores, no hooks, no hidden wiring. If a name isn't declared, the compiler rejects it and says what to add.
* **Every mutation happens at the event site** — the button that changes state says so, in its own line.
* **Stateless is the default** — a file with no `@state` compiles to pure HTML with zero client JavaScript. Interactivity is opt-in, per file.
* **No closing tags, no braces, no framework runtime** — indentation is structure, and the compiler emits HTML plus, when a file declares state, one small runtime (~13 KB, unminified).

Humans can write NML too — it's friendly to look at and easy to learn. But every design decision is made for the agent author and the human auditor, in that order.

## 📊 Measured, not claimed

Most framework comparisons are marketing. Since 2.3.0, every NML build emits **`nml-stats.json`** — per-file source size, AST-derived construct counts, and output sizes, computed by the compiler itself. The numbers below come from that file.

**Paired build** — a meal-planning app (recipe collection, detail view, week planner, grocery list), built twice from the same spec:

- **NML view layer: 178 lines** across 6 files
- **TypeScript/React view layer: 505 lines**

That's **about 65% fewer lines** for the same app — one paired build, view layer only, not a universal constant. The point isn't the exact percentage; it's that you don't have to take our word for it. The same stats file reports the NML build's full shape — 6,541 source bytes, 19 state declarations, 14 event actions, a 249-byte initial-state seed — and every NML app produces one. Run a build, read the file, check us.

## 🎮 Try it Out

**[→ Open the Interactive Playground](https://nml-playground.pages.dev)**

Write NML in the browser — see compiled HTML update live. No install required.

---

## ✨ The "Aha!" Moment

This is the real top of that app's main view — the file the stats above were measured from:

```nml
// views/index.nml (excerpt)
@state.recipes([])
@state.selectedId("")
@state.showAdd(false)
@state.mon("")
@state.tue("")
// …one declaration per weekday, plus pantry and checklist state

div.class("app")
    header.class("top")
        h1 | Meal Planner
        button.class("btn primary").on:click("showAdd = !showAdd") | Add a recipe
    @if(showAdd)
        @include("partials/add-form.nml")
    @endif
    main.class("recipes")
        @if(selectedId)
            @include("partials/recipe-detail.nml")
        @else
            @include("partials/collection.nml")
        @endif
    @include("partials/week-plan.nml")
    @include("partials/grocery-list.nml")
```

Everything an auditor needs is on the page: the state inventory at the top, a toggle written where the click happens, and conditional rendering that swaps a detail view in for the collection — a whole class of "wrong view rendered" bugs is structurally impossible, because the two views are branches of one `@if`, not separate routes an agent can wire up wrong.

## 🚀 Quick Start

### New Project

```bash
bunx @nml-lang/cli init
```

The wizard asks for a name, stack (**Edge**, **Static**, or **Hybrid**), and optional extras (HTMX, Alpine.js, Tailwind). It scaffolds everything and never overwrites existing files.

```bash
cd my-app
bun install
nml dev          # Vite dev server with HMR
nml build        # Detect libs → download CDN assets → Vite build
nml deploy       # Build + wrangler deploy
nml test         # NML lint (parse errors with file:line) + bun test
```

### Existing Project — Add the Vite Plugin

```bash
bun add -d @nml-lang/vite-plugin
```

```typescript
// vite.config.ts
import { defineConfig } from "vite";
import nml from "@nml-lang/vite-plugin";

export default defineConfig({
  plugins: [nml({ viewsDir: "views" })],
});
```

Import `.nml` files directly as ES modules:

```javascript
import render, { html } from "./views/index.nml";

// html — pre-rendered string with empty context
// render(context) — re-renders with variables
document.body.innerHTML = render({ title: "Hello" });
```

## 📖 NML Syntax

NML uses indentation to express nesting; there is no closing tag. The first indented line of a file sets its unit — 2 spaces, 4 spaces, or a tab — and the whole file must use it (a mismatch is an error naming the unit the file established).

### Elements & Attributes

```nml
div.class("container").id("main")
    h1 | Hello, World
    p | A paragraph.
```

### Template Variables & Filters

Variables are HTML-escaped by default. You can use filters or opt out entirely.

```nml
h1 | Welcome, {{ user.name }}!
p  | Price: {{ price|default("0.00") }}
script.x-data="{{ alpineState|json }}"
div | {{ dangerousHtml|raw }}
```

### Loops & Conditionals

NML uses Python-like truthiness. Empty arrays `[]` and empty strings `""` evaluate to `false`.

```nml
@if(items)
    ul
        @each(items as item)
            li | {{ item.name }}
@else
    p | No items found.
```

Chain conditions with `@else if`:

```nml
@if(user.isAdmin)
    span | Admin
@else if(user.isModerator)
    span | Moderator
@else
    span | User
@endif
```

### Components

Define in `components.nml`, use anywhere:

```nml
@define.Card
    div.class("card")
        div.class("card-header")
            @slot.header
        div.class("card-body")
            @slot
    @style:
        .card { border: 1px solid #ddd; padding: 1rem; }

// Usage:
@Card
    @slot.header
        h2 | My Title
    p | Card body content.
```

* `@slot` — default slot for child content.

* `@slot.name` — named slot.

* `@style:` — scoped CSS block. A stable `nml-c-xxxxxx` attribute is auto-injected.

### Props

```nml
@define.Button
    button.class("btn btn-{{ prop.kind }}")
        | {{ prop.label }}

@Button.kind("primary").label("Save")
```

### Partials (`@include`)

Split large templates into smaller files:

```nml
// views/index.nml
doctype.html
html
    head
        @include("partials/head.nml")
    body
        @include("partials/nav.nml")
        main | {{ content }}
```

Includes inherit the parent context and support nesting. Circular includes throw a parse error. The Vite plugin resolves includes in all of its render paths — dev, HMR, and production builds — so a partial that works in dev works in the bundle. Client builds embed every partial's source in the emitted module at build time, so nothing in the browser ever needs a `readFile`; an `@include` that cannot be resolved fails the build, naming the include path, the including file and where the compiler looked.

### Events

`on:*` maps directly to the equivalent `on*` HTML attribute.

```nml
button.on:click("handleClick()")
    | Click me
```

### State (`@state`)

Declare client state at the top of a file — stateful apps use the same templates as stateless ones, and files with no `@state` render exactly as before, with zero client JavaScript.

```nml
@state.count(0)
@state.items(["a", "b"])

p | Count: {{ count }}
button.on:click("count++") | Increment
button.on:click("count = 0") | Reset
```

Declared state seeds the render context, so `{{ }}`, `@if`, and `@each` work with it like any other variable. Handlers that touch declared state become `data-nml-action` attributes instead of inline `on*` handlers; anything else passes through unchanged. The compiler also serializes the initial state into a `<script type="application/json" data-nml-state>` payload for the client runtime to pick up.

State is file-local by design: a partial declares the names its own actions use. There is no global store, no computed values, and no watchers — if state changes, the line that changed it is in the file, on the element that caused it. Referencing an undeclared name is a compile error, and the error names the declaration to add.

> The `@nml-lang/state` runtime wires `data-nml-action` up: full-page files auto-mount through the Vite plugin, and fragments mount manually with `mountNmlState`. HTMX and Alpine still work alongside it for server-driven interactivity.

v1 limits: file-level state only (no component-local state), one state action per element, no comparison expressions in `@if`. Full reference: [`docs/templating.md`](docs/templating.md).

## 📈 Build Stats (`nml-stats.json`)

Every production build writes `nml-stats.json` next to the output (Vite plugin option `stats`, on by default). Counts are derived from the AST, never from text matching, so the numbers mean the same thing for every project and every author — human or agent.

Per file: source bytes and lines; counts of `@state` declarations, state actions, `@each`, `@if`, and `@include`; the state-seed size; emitted HTML and module sizes; and compile time. Plus a totals rollup:

```json
{
  "version": 1,
  "totals": {
    "files": 6,
    "sourceBytes": 6541,
    "sourceLines": 178,
    "seedBytes": 249,
    "htmlBytes": 4790,
    "moduleBytes": 0,
    "counts": { "state": 19, "actions": 14, "each": 4, "if": 17, "includes": 5 }
  }
}
```

*(Totals from the paired build above — the whole app's initial state serializes to 249 bytes.)*

The compiler exposes the same data programmatically as `computeFileStats` in `@nml-lang/compiler-ts`, for agents and tooling that want to measure a codebase without building it.

## 🧠 AI-Native (MCP Server)

The `@nml-lang/mcp-server` exposes tools to any MCP-compatible AI assistant (Windsurf, Claude, Cursor, Zed) so it can write and validate NML flawlessly:

* `nml_compile` — Compile NML source to HTML.

* `nml_lint` — Validate NML syntax, returning exact `line:column` errors.

* `nml_list_components` — Parse `components.nml` and return `@define` documentation.

### Add to Windsurf

In `~/.codeium/windsurf/mcp_config.json`:

```json
{
  "mcpServers": {
    "nml": {
      "command": "bun",
      "args": ["run", "/absolute/path/to/NML/packages/mcp-server/src/index.ts"]
    }
  }
}
```

### Add to Claude Desktop

In `~/Library/Application Support/Claude/claude_desktop_config.json` (macOS) or `%APPDATA%\Claude\claude_desktop_config.json` (Windows):

```json
{
  "mcpServers": {
    "nml": {
      "command": "bun",
      "args": ["run", "/absolute/path/to/NML/packages/mcp-server/src/index.ts"]
    }
  }
}
```

### Add to Cursor

In `~/.cursor/mcp.json` (or via Cursor Settings → MCP):

```json
{
  "mcpServers": {
    "nml": {
      "command": "bun",
      "args": ["run", "/absolute/path/to/NML/packages/mcp-server/src/index.ts"]
    }
  }
}
```

### Add to Zed

In your Zed `settings.json` (macOS: `~/.config/zed/settings.json`):

```json
{
  "context_servers": {
    "nml": {
      "command": {
        "path": "bun",
        "args": ["run", "/absolute/path/to/NML/packages/mcp-server/src/index.ts"]
      }
    }
  }
}
```

## 📦 Monorepo Packages

| Package | npm | Description |
|---|---|---|
| [`@nml-lang/compiler-ts`](packages/compiler-ts/) | [![npm](https://img.shields.io/npm/v/%40nml-lang%2Fcompiler-ts?color=000)](https://www.npmjs.com/package/@nml-lang/compiler-ts) | Core TS compiler — lexer, parser, renderer, CompilerAdapter |
| [`@nml-lang/state`](packages/state/) | [![npm](https://img.shields.io/npm/v/%40nml-lang%2Fstate?color=000)](https://www.npmjs.com/package/@nml-lang/state) | Minimal client runtime — mounts `@state`, wires `data-nml-action` |
| [`@nml-lang/cli`](packages/cli/) | [![npm](https://img.shields.io/npm/v/%40nml-lang%2Fcli?color=000)](https://www.npmjs.com/package/@nml-lang/cli) | `nml` binary — init, dev, build, deploy, test commands |
| [`@nml-lang/vite-plugin`](packages/vite-plugin-nml/) | [![npm](https://img.shields.io/npm/v/%40nml-lang%2Fvite-plugin?color=000)](https://www.npmjs.com/package/@nml-lang/vite-plugin) | Vite transform plugin — `*.nml` → ESM, HMR, HTML emission |
| [`@nml-lang/router`](packages/router/) | [![npm](https://img.shields.io/npm/v/%40nml-lang%2Frouter?color=000)](https://www.npmjs.com/package/@nml-lang/router) | Universal routing layer (`views/` → URL mapping) |
| [`@nml-lang/bun-server`](packages/bun-server/) | [![npm](https://img.shields.io/npm/v/%40nml-lang%2Fbun-server?color=000)](https://www.npmjs.com/package/@nml-lang/bun-server) | Zero-config Bun HTTP server with file-based routing |
| [`@nml-lang/mcp-server`](packages/mcp-server/) | [![npm](https://img.shields.io/npm/v/%40nml-lang%2Fmcp-server?color=000)](https://www.npmjs.com/package/@nml-lang/mcp-server) | `stdio` MCP server for AI assistants |
| [`worker-template`](packages/worker-template/) | — | Hono + Cloudflare Workers scaffold | 

## 🔌 Compiler API (Low-Level)

```typescript
import { nmlCompiler, buildAst, generateHtml, NMLParserError } from "@nml-lang/compiler-ts";

// High-level render (async)
const html = await nmlCompiler.render('h1 | Hello {{ name }}', { name: "World" });

// Low-level AST parsing
try {
  const ast = buildAst(source);
  const rawHtml = await generateHtml(ast, 0, context);
} catch (err) {
  if (err instanceof NMLParserError) {
    console.error(`Error at ${err.loc.line}:${err.loc.column} — ${err.message}`);
  }
}
```

## 🖥️ Bun Server

Run NML as a standalone Bun HTTP server — no Hono, no Workers required:

```typescript
import { startServer } from "@nml-lang/bun-server";

await startServer({ port: 3000, viewsDir: "./views" });
```

File-based routing works automatically: `views/users/[id].nml` → `/users/:id`.

## ☁️ Edge Worker (Hono + Cloudflare)

The `worker-template` package is a ready-to-use edge scaffold:

```text
worker-template/
  worker/index.ts       # Hono app — render NML inline, add API routes
  views/index.nml       # Default view
  components.nml        # Component definitions
  vite.config.ts        # Vite + @nml-lang/vite-plugin, proxy to localhost:8787
  wrangler.jsonc        # Cloudflare Workers config
```

## 🛠️ Design Principles

* **Agent = author, human = auditor:** The language optimizes for an agent writing correctly the first time and a human verifying it at a glance. Anything that helps one and hurts the other gets scrutinized; auditability wins ties.

* **Server-rendered by default:** Pages render instantly and work without JavaScript.

* **No VDOM, no hydration:** NML → HTML is a pure function.

* **Components are simple:** Input + slots → HTML. Scoped styles injected only when used.

* **State is declared, not hidden:** `@state` lives at the top of the file where anyone can read it, and every mutation is visible at the event site. Files without it ship zero client JS.

* **Measured by default:** The compiler reports the size and shape of everything it builds (`nml-stats.json`), so claims about an NML codebase are checkable instead of vibes.

* **Interactivity is progressive:** Use native HTML, `on:*` events, HTMX, or Alpine.js.

* **Toolchain is thin:** Bun + Vite + Wrangler. No webpack, no Babel, no framework runtime.

* **AI-native:** The MCP server makes NML a first-class tool for autonomous AI coding assistants.

---

## 🗺️ Roadmap

See [`Project Roadmap.md`](docs/Project%20Roadmap.md).

---

<p align="center">Built with ❤️ using <a href="https://bun.sh">Bun</a> · Deployed on <a href="https://workers.cloudflare.com">Cloudflare Workers</a></p>
