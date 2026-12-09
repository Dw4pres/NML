# Stateless app with partials

A complete mini app: one full-page `.nml` view that pulls in partials with
`@include`, built by the NML Vite plugin with **zero entry wiring**.

```
views/index.nml            the page
views/partials/header.nml  @include("partials/header.nml")
views/partials/card.nml    includes card-note.nml in turn
views/partials/footer.nml
vite.config.ts             plugins: [nml()] — that is all
```

There is no `index.html`. With `.nml` pages under `views/` and no
`index.html`, the plugin supplies a default page entry, so:

```bash
bun install
bun run build      # vite build -> dist/index.html (no JavaScript for a stateless page)
```

What it demonstrates:

- `@include("relative/path.nml")` — paths resolve relative to the including file; partials can include partials.
- An `@include` that cannot be resolved fails the build, naming the include path, the including file and where the compiler looked.
- Indentation is inferred from the first indented line (2 spaces, 4 spaces or a tab); this example uses 4 spaces.

An `index.html` that wires no `.nml` module fails the build with the fix in the message.
