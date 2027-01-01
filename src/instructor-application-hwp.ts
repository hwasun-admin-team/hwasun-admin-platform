import init, { HwpDocument } from "@rhwp/core";
import wasmUrl from "@rhwp/core/rhwp_bg.wasm?url";
import { readInstructorApplicationTables } from "./instructor-application";

export async function readInstructorApplicationHwp(file: File) {
  if (!/\.hwp(?:x)?$/iu.test(file.name) || file.size === 0 || file.size > 20 * 1024 * 1024) {
    throw new Error("20MB 이하의 HWP 또는 HWPX 지원서를 선택해 주세요.");
  }
  await init({ module_or_path: wasmUrl });
  const doc = new HwpDocument(new Uint8Array(await file.arrayBuffer()));
  try {
    const controls = JSON.parse(doc.getControls()) as { ctrlCh: number; list: number; para: number; controlIndex: number }[];
    const tables: string[][] = [];
    for (const control of controls.filter(item => item.list === 0 && item.ctrlCh === 11).slice(0, 24)) {
      const path = [0, control.para, control.controlIndex] as const;
      let cellCount: number;
      try { ({ cellCount } = JSON.parse(doc.getTableDimensions(...path))); } catch { continue; }
      if (!Number.isInteger(cellCount) || cellCount < 1 || cellCount > 200) continue;
      const cells = Array.from({ length: cellCount }, (_, cell) => {
        const count = Math.min(doc.getCellParagraphCount(...path, cell), 16);
        return Array.from({ length: count }, (_, paragraph) => {
          const length = Math.min(doc.getCellParagraphLength(...path, cell, paragraph), 500);
          return length > 0 ? doc.getTextInCell(...path, cell, paragraph, 0, length) : "";
        }).join(" ");
      });
      tables.push(cells);
    }
    return readInstructorApplicationTables(tables);
  } finally {
    doc.free();
  }
}
