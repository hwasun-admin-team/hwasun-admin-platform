import { expect, it } from "vitest";
import { isPortalState } from "../src/state-validation";
import { seed } from "../src/model";
import { BrowserRepository } from "../src/repository";
it("accepts seed and older optional-collection-free snapshots", () => {
  expect(isPortalState(seed)).toBe(true);
  const { phases, reviews, replies, ...old } = seed;
  expect(isPortalState(old)).toBe(true);
});
it("rejects null rows, bad revisions and duplicate entity identities", () => {
  for (const patch of [
    { tasks: [null] },
    { tasks: [{ ...seed.tasks[0], revision: 0 }] },
    { tasks: [seed.tasks[0], seed.tasks[0]] },
    { feedback: [{ ...seed.feedback[0], result: {} }] },
    { decisions: [{ ...seed.decisions[0], id: "" }] },
  ])
    expect(isPortalState({ ...seed, ...patch })).toBe(false);
});
it("validates every optional collection that UI renders", () => {
  for (const patch of [
    { phases: [{}] },
    { replies: {} },
    { replies: [{ id: "r", feedbackId: "f", author: "a", body: 42 }] },
    {
      reviews: [
        {
          id: "r",
          feedbackId: "f",
          reviewer: "a",
          version: "v",
          result: "통과",
          createdAt: null,
        },
      ],
    },
  ])
    expect(isPortalState({ ...seed, ...patch })).toBe(false);
});
it("rejects malformed JSON without leaking raw content or overwriting storage", async () => {
  let writes = 0;
  const repo = new BrowserRepository({
    getItem: () => '{"private-fixture',
    setItem: () => {
      writes++;
    },
  });
  const error = await repo.load().catch((error) => error);
  expect(error.message).not.toContain("private-fixture");
  expect(error.message).toContain("덮어쓰지 않았습니다");
  expect(writes).toBe(0);
});
it("malformed nested storage is refused before command mutation", async () => {
  let writes = 0;
  const repo = new BrowserRepository({
    getItem: () =>
      JSON.stringify({ ...seed, replies: [{ id: "r", body: {} }] }),
    setItem: () => {
      writes++;
    },
  });
  await expect(
    repo.execute({
      type: "decision",
      id: seed.decisions[0].id,
      resolved: true,
      revision: 1,
    }),
  ).rejects.toThrow("읽을 수 없습니다");
  expect(writes).toBe(0);
});
