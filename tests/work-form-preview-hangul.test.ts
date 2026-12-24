import {readFileSync} from "node:fs";
import {afterEach, beforeEach, expect, it, vi} from "vitest";
import type {HangulPage} from "../src/work-form-preview-hangul.worker";

let deliver: (value: HangulPage | null) => void;
const channel = {
  onmessage: (_: {data: File | number}) => {},
  postMessage: (value: HangulPage | null) => deliver(value),
};
function ask(data: File | number) {
  return new Promise<HangulPage | null>(resolve => {
    deliver = resolve;
    channel.onmessage({data});
  });
}

beforeEach(async () => {
  vi.resetModules();
  vi.stubGlobal("self", channel);
  const {initSync} = await import("@rhwp/core");
  initSync({module:readFileSync("node_modules/@rhwp/core/rhwp_bg.wasm")});
  await import("../src/work-form-preview-hangul.worker");
});
afterEach(() => vi.unstubAllGlobals());

it.each(["hwp","hwpx"])("%s 원본에서 두 쪽을 각각 렌더링하고 쪽 범위를 검사한다", async ext => {
  const {HwpDocument} = await import("@rhwp/core");
  const doc = HwpDocument.createEmpty();
  let file: File;
  try {
    doc.createBlankDocument();
    doc.insertText(0, 0, 0, "복무신청서");
    doc.insertPageBreak(0, 0, 5);
    doc.insertText(0, 1, 0, "뒷면");
    const bytes = ext === "hwp" ? doc.exportHwp() : doc.exportHwpx();
    file = new File([new Uint8Array(bytes)], "복무신청서." + ext);
  } finally { doc.free(); }
  const first = await ask(file);
  expect(first).toMatchObject({page:0, total:2, text:"복무신청서"});
  expect(first!.image.type).toBe("image/svg+xml");
  expect(await first!.image.text()).toContain(">복</text>");
  expect(first!.width * first!.height).toBeLessThan(5_010_000);
  expect(await ask(1)).toMatchObject({page:1, total:2, text:"뒷면"});
  expect(await ask(2)).toBeNull();
});

it("보관함의 한글 서식을 열어 제목과 표를 보여 준다", async () => {
  const {hangulTemplateFile} = await import("../src/work-form-hangul");
  const {workTemplates} = await import("../src/work-forms-catalog");
  const first = await ask(await hangulTemplateFile(workTemplates[0]));
  expect(first!.text).toContain(workTemplates[0].title);
  expect(await first!.image.text()).toContain(">연</text>");
});

it("한글 파일로 이름만 바꾼 문서를 거부하고 원문이나 엔진 오류를 반환하지 않는다", async () => {
  expect(await ask(new File(["보호 대상"], "기관 서식.hwpx"))).toBeNull();
  expect(await ask(new File(["보호 대상"], "기관 서식.hwp"))).toBeNull();
  expect(await ask(new File(["보호 대상"], "기관 서식.csv"))).toBeNull();
});
