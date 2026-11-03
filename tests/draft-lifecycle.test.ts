import { expect, it } from "vitest";
import { clearConfirmedDraft } from "../src/draft-lifecycle";
import { TaskDrafts } from "../src/task-drafts";
import { OpinionDrafts } from "../src/opinion-drafts";
import { seed } from "../src/model";
it("confirmed task write removes exactly that draft despite a later read failure", () => {
  const tasks = new TaskDrafts(),
    opinions = new OpinionDrafts();
  for (const task of seed.tasks.slice(0, 2))
    tasks.remember(task, { ...task, title: "edited" });
  const task = seed.tasks[0];
  clearConfirmedDraft(
    { type: "task", id: task.id, revision: 1, patch: task },
    tasks,
    opinions,
  );
  expect(tasks.get(task.id)).toBeUndefined();
  expect(tasks.size).toBe(1);
});
it("confirmed feedback clears only its exact target and version", () => {
  const tasks = new TaskDrafts(),
    opinions = new OpinionDrafts();
  opinions.rememberOpinion("v1", "one", {
    kind: "제안",
    description: "confirmed",
  });
  opinions.rememberOpinion("v2", "one", {
    kind: "제안",
    description: "unrelated",
  });
  clearConfirmedDraft(
    {
      type: "feedback",
      item: {
        id: "f1",
        page: "lesson",
        version: "v1",
        target: "one",
        description: "confirmed",
        kind: "제안",
        author: "fixture",
        status: "접수",
        createdAt: "",
      },
    },
    tasks,
    opinions,
  );
  expect(opinions.opinion("v1", "one")).toBeUndefined();
  expect(opinions.opinion("v2", "one")?.description).toBe("unrelated");
});
it("confirmed reply or status never discards other opinions", () => {
  const tasks = new TaskDrafts(),
    opinions = new OpinionDrafts();
  opinions.rememberReply("f1", "confirmed");
  opinions.rememberReply("f2", "remaining");
  clearConfirmedDraft(
    { type: "reply", id: "r1", feedbackId: "f1", body: "confirmed" },
    tasks,
    opinions,
  );
  clearConfirmedDraft(
    { type: "status", id: "f2", revision: 1, status: "완료" },
    tasks,
    opinions,
  );
  expect(opinions.reply("f1")).toBe("");
  expect(opinions.reply("f2")).toBe("remaining");
});
