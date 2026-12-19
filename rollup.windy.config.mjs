import { readFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { nodeResolve } from "@rollup/plugin-node-resolve";
import { transform } from "esbuild";
import svelte from "rollup-plugin-svelte";
import { transformCodeToESMPlugin } from "@windycom/plugin-devtools";

const output = process.env.AER_WINDY_BUILD_DIR ?? "dist/windy-plugin";
const backendUrl = new URL(process.env.AER_BACKEND_URL ?? "https://aer-wind-map-production.up.railway.app");
if (backendUrl.protocol !== "https:" && backendUrl.hostname !== "localhost")
  throw new Error("AER_BACKEND_URL must use HTTPS");
mkdirSync(output, { recursive: true });

export default {
  input: "src/windy/plugin.svelte",
  external: (id) => id.startsWith("@windy/"),
  output: { file: `${output}/plugin.min.js`, format: "es" },
  plugins: [
    svelte({ emitCss: false }),
    {
      name: "aer-inline-css",
      resolveId(id, importer) {
        // Leaflet's UMD entry writes window.L, which belongs to Windy.
        if (id === "leaflet") return resolve("node_modules/leaflet/dist/leaflet-src.esm.js");
        if (!id.endsWith(".css?inline")) return null;
        const path = id.slice(0, -7);
        return resolve(path.startsWith(".") ? dirname(importer) : "node_modules", path) + "?inline";
      },
      load(id) {
        if (!id.endsWith(".css?inline")) return null;
        return `export default ${JSON.stringify(readFileSync(id.slice(0, -7), "utf8"))};`;
      },
      async transform(code, id) {
        if (!id.endsWith(".ts")) return null;
        const result = await transform(code, { loader: "ts", target: "es2022", define: {
          "import.meta.env.AER_BACKEND_URL": JSON.stringify(backendUrl.origin),
        } });
        return { code: result.code, map: null };
      },
    },
    nodeResolve({ browser: true, dedupe: ["svelte"] }),
    transformCodeToESMPlugin(),
    {
      name: "aer-minify",
      async renderChunk(code) {
        const result = await transform(code, { loader: "js", target: "es2022", minify: true, legalComments: "inline" });
        return { code: result.code, map: null };
      },
    },
  ],
};
