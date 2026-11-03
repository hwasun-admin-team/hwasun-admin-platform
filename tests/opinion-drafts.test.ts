import { it, expect } from "vitest";
import { OpinionDrafts } from "../src/opinion-drafts";
it("opinions separated by exact preview version and target; copy cannot mutate stored values", () => {
  const d = new OpinionDrafts();
  d.rememberOpinion("v1", "summary", {
    kind: "오류",
    description: "가상 의견",
  });
  expect(d.opinion("v2", "summary")).toBeUndefined();
  expect(d.opinion("v1", "other")).toBeUndefined();
  const copy = d.opinion("v1", "summary")!;
  copy.description = "changed";
  expect(d.opinion("v1", "summary")?.description).toBe("가상 의견");
});
it("blank drafts removed and explicit discard only removes selected target", () => {
  const d = new OpinionDrafts();
  d.rememberOpinion("v1", "a", { kind: "제안", description: "A" });
  d.rememberOpinion("v1", "b", { kind: "오류", description: "B" });
  d.removeOpinion("v1", "a");
  expect(d.opinionCount).toBe(1);
  d.rememberOpinion("v1", "b", { kind: "오류", description: "  " });
  expect(d.size).toBe(0);
});
it("replies kept separately, removed on confirmed save, all cleared on account/project loss", () => {
  const d = new OpinionDrafts();
  d.rememberReply("1", "답변");
  d.rememberReply("2", "다른 답변");
  d.removeReply("1");
  expect(d.reply("1")).toBe("");
  expect(d.reply("2")).toBe("다른 답변");
  d.rememberOpinion("v1", "a", { kind: "제안", description: "A" });
  expect(d.size).toBe(2);
  d.clear();
  expect(d.size).toBe(0);
  expect(d.reply("2")).toBe("");
});
