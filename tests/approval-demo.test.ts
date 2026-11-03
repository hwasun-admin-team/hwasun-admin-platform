import { expect, it } from "vitest";
import {
  actOnDemo,
  demoSeed,
  saveDemoDraft,
  validateDemoDraft,
} from "../src/approval-demo";
it("expense draft submits, returns with reason, edits and approves with retained history", () => {
  let doc = demoSeed()[0];
  doc = actOnDemo(doc, "제출", "작성자 체험", doc.revision);
  doc = actOnDemo(doc, "반려", "검토자 체험", doc.revision, "수량 설명 추가");
  doc = saveDemoDraft(
    doc,
    { ...doc, body: "가상 카드 10묶음" },
    "작성자 체험",
    doc.id,
  );
  doc = actOnDemo(doc, "제출", "작성자 체험", doc.revision);
  doc = actOnDemo(doc, "승인", "검토자 체험", doc.revision);
  expect(doc.status).toBe("승인");
  expect(doc.history.map((item) => item.action)).toEqual([
    "가상 초안 준비",
    "모의 제출",
    "모의 반려",
    "반려 후 초안 수정",
    "모의 제출",
    "모의 승인",
  ]);
  expect(doc.history[2].note).toBe("수량 설명 추가");
});
it("requires rejection reason and forbids review of a draft", () => {
  const [draft, submitted] = demoSeed();
  expect(() => actOnDemo(submitted, "반려", "검토자 체험", 1, " ")).toThrow(
    "반려 사유",
  );
  expect(() => actOnDemo(draft, "승인", "검토자 체험", 1)).toThrow("승인 대기");
});
it("simulated role and immutable submitted/approved document guards", () => {
  const [draft, submitted] = demoSeed();
  expect(() => actOnDemo(draft, "제출", "검토자 체험", 1)).toThrow(
    "작성자 체험",
  );
  expect(() => actOnDemo(submitted, "승인", "작성자 체험", 1)).toThrow(
    "검토자 체험",
  );
  expect(() =>
    saveDemoDraft(submitted, submitted, "작성자 체험", submitted.id),
  ).toThrow("수정할 수");
  const approved = actOnDemo(submitted, "승인", "검토자 체험", 1);
  expect(() =>
    actOnDemo(approved, "반려", "검토자 체험", approved.revision, "수정"),
  ).toThrow("승인 대기");
});
it("duplicate stale action cannot append a second approval", () => {
  const doc = actOnDemo(demoSeed()[1], "승인", "검토자 체험", 1);
  expect(() => actOnDemo(doc, "승인", "검토자 체험", 1)).toThrow("이미 바뀐");
  expect(doc.history).toHaveLength(2);
});
it("expense amounts and invalid dates are rejected without mutating seed", () => {
  const original = demoSeed()[0];
  for (const amount of [0, -1, 1.5, NaN, 100000001])
    expect(() => validateDemoDraft({ ...original, amount })).toThrow(
      "가상 금액",
    );
  for (const date of ["wrong", "2026-99-99", "2026-02-30"])
    expect(() => validateDemoDraft({ ...original, date })).toThrow("날짜");
  expect(original.revision).toBe(1);
});
it("lesson requires observations and discards irrelevant expense amount", () => {
  const lesson = demoSeed()[1];
  expect(() =>
    saveDemoDraft(
      undefined,
      { ...lesson, observation: " " },
      "작성자 체험",
      "SIM-003",
    ),
  ).toThrow("관찰 기록");
  const doc = saveDemoDraft(
    undefined,
    { ...lesson, amount: 999 },
    "작성자 체험",
    "SIM-003",
  );
  expect(doc.amount).toBe(0);
  expect(doc.status).toBe("작성 중");
});
it("each new page seed is independent and inputs have bounded lengths", () => {
  const first = demoSeed();
  first[0].history.push({ action: "test", note: "" });
  expect(demoSeed()[0].history).toHaveLength(1);
  expect(() =>
    validateDemoDraft({ ...first[0], title: "a".repeat(101) }),
  ).toThrow("길이");
});
