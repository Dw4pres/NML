# @state app with partials

A complete mini app: a `@state` view built from partials, mounted with
`mountNmlState` from `@nml-lang/state`.

```
index.html                     module script -> /src/main.ts
src/main.ts                    mountNmlState({ render: view, root })
views/index.nml                @state.count(0) + @include partials
views/partials/header.nml
views/partials/controls.nml    on:click handlers; includes step-note.nml
```

```bash
bun install
bun run build      # vite build -> dist/index.html + dist/assets/*.js
```

How the includes work in the browser:

- The Vite plugin resolves every `@include` at build time and embeds the
  partial sources in the view module (an `includes` table).
- `mountNmlState({ render: view })` re-renders from that module, so no
  `readFile` is needed (or possible) at runtime. An `@include` that cannot be
  resolved fails the build, naming the path, the including file and where the
  compiler looked.

Delete `index.html` and `src/main.ts` and the build still works: the plugin
supplies a default page entry that mounts the view for you.

A partial that carries `on:click` handlers declares the `@state` names it
uses (`@state.count(0)` in `controls.nml`) so the compiler can translate the
actions; the including page's state values win at render time.
