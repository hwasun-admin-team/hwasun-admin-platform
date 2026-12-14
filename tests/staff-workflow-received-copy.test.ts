import { expect, it } from "vitest";
import { materialCopy, materialCopyName, materialTextCopy } from "../src/staff-workflow-received-copy";
import { workflowFileDigest, staffWorkflowFileMaxBytes } from "../src/staff-workflow-files-api";

it("marks copies once and keeps names inside the workflow file limit", () => {
  expect(materialCopyName("행정안내 (수정본).hwpx")).toBe("행정안내 (수정본).hwpx");
  expect(materialCopyName("문서".repeat(97) + ".hwpx").length).toBeLessThanOrEqual(200);
});

it("rejects renamed identical, spoofed, empty and oversized files", async () => {
  const original = new File(["안내"], "원본.txt");
  const digest = await workflowFileDigest(await original.arrayBuffer());
  await expect(materialCopy(new File([original], "다른이름.txt"), digest)).rejects.toThrow("원본과 내용이 같습니다");
  await expect(materialCopy(new File([original], "문서.pdf"), digest)).rejects.toThrow("파일 형식");
  await expect(materialCopy(new File([], "empty.txt"), digest)).rejects.toThrow("빈 파일");
  await expect(materialCopy({size:staffWorkflowFileMaxBytes + 1} as File, digest)).rejects.toThrow("20 MB");
});

it("validates edited CSV, preserves Korean CRLF content and leaves the original intact", async () => {
  const before = "업무,담당\r\n분류,행정";
  const original = new File([before], "안내.csv", { type: "application/octet-stream" });
  const digest = await workflowFileDigest(await original.arrayBuffer());
  expect(() => materialTextCopy(original, '업무,"담당', before)).toThrow("따옴표");
  const copy = await materialCopy(materialTextCopy(original, "업무,담당\n분류,교육", before), digest);
  expect(copy.name).toBe("안내 (수정본).csv");
  expect(copy.type).toBe("text/csv");
  expect(await copy.text()).toBe("업무,담당\r\n분류,교육");
  expect(await original.text()).toBe(before);
});
