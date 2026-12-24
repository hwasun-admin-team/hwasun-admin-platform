import { localPreviewBundle } from "./scripts/build-local-preview.mjs";
import { createReadStream, readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

/** Version-pinned PDF runtime resources; never serve arbitrary node_modules. */
function pdfAssets(): Plugin {
  const require = createRequire(import.meta.url);
  const packageRoot = dirname(require.resolve("pdfjs-dist/package.json"));
  const assets = new Map<string, string>();
  const directories = [
    ["cmaps", "cmaps"],
    ["standard_fonts", "standard_fonts"],
    ["wasm", "wasm"],
    ["iccs", "iccs"],
    ["images", "web/images"],
  ] as const;
  for (const [urlDirectory, sourceDirectory] of directories) {
    const sourceRoot = join(packageRoot, sourceDirectory);
    for (const entry of readdirSync(sourceRoot, { withFileTypes: true })) {
      if (!entry.isFile() || entry.name.startsWith("quickjs")) continue;
      assets.set(`pdfjs-assets/${urlDirectory}/${entry.name}`, join(sourceRoot, entry.name));
    }
  }
  assets.set("pdfjs-assets/LICENSE", join(packageRoot, "LICENSE"));
  const contentTypes: Record<string, string> = {
    wasm: "application/wasm", js: "text/javascript", svg: "image/svg+xml",
    png: "image/png", gif: "image/gif", ttf: "font/ttf", otf: "font/otf",
  };
  return {
    name: "hwasun-pdfjs-assets",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        let pathname: string;
        try { pathname = decodeURIComponent(new URL(request.url ?? "/", "http://localhost").pathname).replace(/^\//, ""); }
        catch { next(); return; }
        const source = assets.get(pathname);
        if (!source || !["GET", "HEAD"].includes(request.method ?? "")) { next(); return; }
        response.setHeader("Content-Type", contentTypes[source.split(".").pop() ?? ""] ?? "application/octet-stream");
        response.setHeader("Content-Length", statSync(source).size);
        response.setHeader("Cache-Control", "no-cache");
        if (request.method === "HEAD") { response.end(); return; }
        createReadStream(source).on("error", () => { response.statusCode = 500; response.end(); }).pipe(response);
      });
    },
    generateBundle() {
      for (const [fileName, source] of assets) this.emitFile({ type: "asset", fileName, source: readFileSync(source) });
    },
  };
}

/** Pass the URL only. The label dialog can preload the chunk without executing it. */
function printEngineUrl(): Plugin {
  return {
    name: "pdf-engine-url",
    apply: "build",
    transformIndexHtml(_html, ctx) {
      if (!ctx.bundle || ctx.path !== "/index.html") return;
      const entry = Object.values(ctx.bundle).find(part => part.type === "chunk" && part.isDynamicEntry &&
        part.facadeModuleId?.replaceAll("\\", "/").endsWith("/@pdf-lib/fontkit/dist/fontkit.es.js"));
      if (!entry) return;
      return [{ tag: "meta", attrs: { name: "print-engine", content: "/" + entry.fileName }, injectTo: "head" }];
    },
  };
}

export default defineConfig({
  build: {
    rollupOptions: {
      input: {
        index: fileURLToPath(new URL("./index.html", import.meta.url)),
        privacy: fileURLToPath(new URL("./privacy.html", import.meta.url)),
      },
    },
  },
  plugins: [pdfAssets(), printEngineUrl(), localPreviewBundle(), {
    name: "local-office-assets",
    configureServer(server) {
      if (server.config.server.host !== "127.0.0.1") return;
      const seal = join(server.config.root, "..", ".pdf", "local-official-seal.png");
      server.middlewares.use("/local-office/seal.png", (request, response, next) => {
        if (request.method !== "GET" || !existsSync(seal)) return next();
        response.setHeader("Content-Type", "image/png");
        response.setHeader("Cache-Control", "no-store");
        createReadStream(seal).pipe(response);
      });
    },
  }],
  // The document engine/viewer load lazily. Prebundle both matching modules so
  // their first request cannot invalidate an already-served dependency graph.
  optimizeDeps: { include: ["pdfjs-dist/legacy/build/pdf.mjs", "pdfjs-dist/legacy/web/pdf_viewer.mjs"] },
});
