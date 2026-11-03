import { describe, it, expect } from "vitest";
import { addFeedback, seed, previewVersion, progress } from "../src/model";
import { BrowserRepository } from "../src/repository";
const input = {
  page: "lesson",
  version: previewVersion,
  target: "lesson-summary",
  description: " 더 크게 보여 주세요 ",
  kind: "제안",
  author: "체험자",
};
describe("공동제작 데이터", () => {
  it("완료된 작업만 진행률에 반영한다", () => {
    expect(progress([])).toBe(0);
    expect(progress(seed.tasks)).toBe(17);
    expect(progress(seed.tasks.map((t) => ({ ...t, status: "완료" })))).toBe(
      100,
    );
  });
  it("위치와 버전을 보존하고 중복은 막되 다른 의견은 허용한다", () => {
    const next = addFeedback(structuredClone(seed), input);
    expect(next.feedback[0]).toMatchObject({
      ...input,
      description: input.description.trim(),
      status: "접수",
    });
    expect(() => addFeedback(next, input)).toThrow("이미 등록");
    expect(
      addFeedback(next, { ...input, description: "색도 바꿔 주세요" }).feedback,
    ).toHaveLength(3);
  });
  it("빈 의견, 초과 길이, 잘못된 위치와 버전을 거부한다", () => {
    for (const patch of [
      { description: "  " },
      { description: "x".repeat(1001) },
      { target: "bad" },
      { target: "constructor" },
      { target: "__proto__" },
      { version: "old" },
      { page: "other" },
    ])
      expect(() => addFeedback(seed, { ...input, ...patch })).toThrow();
  });
  it("저장과 재조회가 일치한다", async () => {
    let raw: string | null = null;
    const repo = new BrowserRepository({
      getItem: () => raw,
      setItem: (_, v) => {
        raw = v;
      },
    });
    expect(await repo.load()).toEqual(seed);
    const next = addFeedback(seed, input);
    await repo.save(next);
    expect(await repo.load()).toEqual(next);
  });
  it("손상 자료를 덮어쓰지 않고 저장 실패를 전파한다", async () => {
    const repo = new BrowserRepository({
      getItem: () => '{"schemaVersion":2}',
      setItem: () => {
        throw new Error("quota");
      },
    });
    await expect(repo.load()).rejects.toThrow();
    await expect(repo.save(seed)).rejects.toThrow("quota");
  });
});
