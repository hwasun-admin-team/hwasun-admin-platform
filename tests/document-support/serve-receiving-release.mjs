import { stat } from "node:fs/promises";
import { resolve } from "node:path";
import { preview } from "vite";

export default async function serveReceivingRelease() {
  const outDir = resolve(process.env.RECEIPT_RELEASE_DIST || "dist");
  if (!(await stat(resolve(outDir, "index.html"))).isFile()) {
    throw new Error("RECEIPT_RELEASE_DIST must point to a built static Site directory.");
  }
  const { httpServer } = await preview({
    configFile: false, build: { outDir }, preview: { host: "127.0.0.1", port: 4183, strictPort: true },
  });
  return () => new Promise((close, reject) => {
    httpServer.close(error => error ? reject(error) : close());
    httpServer.closeAllConnections();
  });
}
