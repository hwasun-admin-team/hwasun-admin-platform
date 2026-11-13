import { it, expect } from "vitest";
import { deflateSync } from "fflate";
import {
  inflateOfficialSection,
  readOfficialHwp,
} from "../src/official-hwp-import";
it("reads original-style DEFLATE section padding without adding it to text", () => {
  const text = new TextEncoder().encode("SYNTHETIC HWP SECTION ".repeat(100)),
    compressed = deflateSync(text),
    padded = new Uint8Array(compressed.length + 17);
  padded.set(compressed);
  expect(inflateOfficialSection(padded)).toEqual(text);
});
it("rejects truncated compressed text instead of returning a partial body", () => {
  const compressed = deflateSync(
    new TextEncoder().encode("SYNTHETIC ".repeat(2000)),
  );
  expect(() => inflateOfficialSection(compressed.slice(0, 5))).toThrow();
});
it("rejects non-HWP input without exposing the private contents", async () => {
  const file = new File(["SYNTHETIC_PRIVATE_CONTENT"], "synthetic.hwp");
  await expect(readOfficialHwp(file)).rejects.toThrow(
    /HWP 본문을 읽지 못했습니다/,
  );
});
