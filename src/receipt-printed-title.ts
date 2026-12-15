import { glyphShape } from "./receipt-glyph";

// Only the visible empty title can start a comparison. The worker never gets
// the file, filename, row metadata or neighbouring cells.
export function comparePrintedTitle(canvas: HTMLCanvasElement, signal: AbortSignal): Promise<string> {
  return new Promise(resolve => {
    const { width, height } = canvas;
    if (signal.aborted || typeof OffscreenCanvas === "undefined" || width > 128 || height > 128) return resolve("");
    let worker: Worker | undefined;
    function finish(value = "") {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
      worker?.terminate();
      resolve(value);
    }
    const stop = () => finish();
    const timer = setTimeout(stop, 1600);
    signal.addEventListener("abort", stop, { once: true });
    try {
      const data = canvas.getContext("2d")?.getImageData(0, 0, width, height).data;
      const sample = data && glyphShape(data, width, height);
      if (!sample) return stop();
      worker = new Worker(new URL("./receipt-glyph.worker.ts", import.meta.url), { type: "module" });
      worker.onmessage = ({ data }) => finish(typeof data === "string" && /^[가-힣]$/u.test(data) ? data : "");
      worker.onerror = event => { event.preventDefault(); stop(); };
      worker.onmessageerror = stop;
      worker.postMessage(sample);
    } catch { stop(); }
  });
}
