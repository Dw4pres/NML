import { defineConfig } from "vite";
import nml from "@nml-lang/vite-plugin";

// No index.html and no entry wiring: with .nml pages under views/, the plugin
// supplies the default page entry and `vite build` emits dist/index.html.
export default defineConfig({
  plugins: [nml({ viewsDir: "views" })],
});
