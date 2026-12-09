import { mountNmlState } from "@nml-lang/state";
import * as view from "../views/index.nml";

// The view module embeds every @include'd partial at build time, so
// mountNmlState re-renders from it directly: no readFile, no hand-rolled glue.
const app = document.getElementById("app")!;
app.innerHTML = view.html;
mountNmlState({ render: view, root: app });
