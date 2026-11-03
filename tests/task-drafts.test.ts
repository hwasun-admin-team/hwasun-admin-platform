import { expect, it } from "vitest";
import { TaskDrafts } from "../src/task-drafts";
import { seed } from "../src/model";
const task = { ...seed.tasks[0], revision: 2 };
const values = {
  title: "unsaved",
  phase: task.phase,
  owner: task.owner,
  status: task.status,
  blocked: "",
};
it("retains original revision after newer server data arrives", () => {
  const d = new TaskDrafts();
  d.remember(task, values);
  d.remember({ ...task, revision: 8 }, { ...values, title: "edited again" });
  expect(d.get(task.id)?.revision).toBe(2);
});
it("returns copies and clears drafts on authorization boundary", () => {
  const d = new TaskDrafts();
  d.remember(task, values);
  const v = d.get(task.id)!;
  v.values.title = "tampered";
  expect(d.get(task.id)?.values.title).toBe("unsaved");
  d.clear();
  expect(d.size).toBe(0);
});
it("removes only the saved draft", () => {
  const d = new TaskDrafts();
  d.remember(task, values);
  d.remember({ ...task, id: "other" }, values);
  d.remove(task.id);
  expect(d.size).toBe(1);
});
it("does not mark untouched values as a draft", () => {
  const d = new TaskDrafts();
  d.remember(task, {
    title: task.title,
    phase: task.phase,
    owner: task.owner,
    status: task.status,
    blocked: task.blocked,
  });
  expect(d.size).toBe(0);
});
