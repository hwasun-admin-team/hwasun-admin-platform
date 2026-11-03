import { expect, it } from "vitest";
import { DraftRecovery } from "../src/draft-recovery";
import { TaskDrafts } from "../src/task-drafts";
import { OpinionDrafts } from "../src/opinion-drafts";
import { seed } from "../src/model";
it("same verified identity/project recovers original task revision and reply", () => {
  const tasks = new TaskDrafts(),
    opinions = new OpinionDrafts(),
    task = { ...seed.tasks[0], revision: 7 };
  tasks.remember(task, { ...task, title: "unsaved" });
  opinions.rememberReply("F1", "private draft");
  const recovery = new DraftRecovery<{
    tasks: TaskDrafts;
    opinions: OpinionDrafts;
  }>();
  recovery.hold("u1", "p1", { tasks, opinions });
  expect(recovery.pending).toBe(true);
  const restored = recovery.recover("u1", "p1")!;
  expect(restored.tasks.get(task.id)?.revision).toBe(7);
  expect(restored.opinions.reply("F1")).toBe("private draft");
  expect(recovery.pending).toBe(false);
});
it("different identity or project destroys quarantined drafts", () => {
  for (const [user, project] of [
    ["u2", "p1"],
    ["u1", "p2"],
  ]) {
    const recovery = new DraftRecovery<string>();
    recovery.hold("u1", "p1", "private");
    expect(recovery.recover(user, project)).toBeUndefined();
    expect(recovery.recover("u1", "p1")).toBeUndefined();
  }
});
it("verified revocation explicitly destroys pending drafts", () => {
  const recovery = new DraftRecovery<string>();
  recovery.hold("u1", "p1", "private");
  recovery.clear();
  expect(recovery.pending).toBe(false);
  expect(recovery.recover("u1", "p1")).toBeUndefined();
});
it("repeated failures cannot replace the first private snapshot", () => {
  const recovery = new DraftRecovery<string>();
  recovery.hold("u1", "p1", "original");
  recovery.hold("u1", "p1", "empty retry");
  expect(recovery.recover("u1", "p1")).toBe("original");
});
it("unverified identity or project is never quarantined", () => {
  const recovery = new DraftRecovery<string>();
  recovery.hold("", "p1", "private");
  recovery.hold("u1", "", "private");
  expect(recovery.pending).toBe(false);
});
