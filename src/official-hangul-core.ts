import init, { HwpDocument } from "@rhwp/core";
import wasmUrl from "@rhwp/core/rhwp_bg.wasm?url";

export async function createOfficialHangulDocument() {
  await init({ module_or_path: wasmUrl });
  return HwpDocument.createEmpty();
}
