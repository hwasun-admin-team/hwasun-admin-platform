import type { Task } from "./model";
type Values = Pick<Task, "title" | "phase" | "owner" | "status" | "blocked">;
export class TaskDrafts {
  private drafts = new Map<string, { revision: number; values: Values }>();
  remember(task: Task, values: Values) {
    const existing = this.drafts.get(task.id);
    const original = {
      title: task.title,
      phase: task.phase,
      owner: task.owner,
      status: task.status,
      blocked: task.blocked,
    };
    if (!existing && JSON.stringify(original) === JSON.stringify(values))
      return;
    this.drafts.set(task.id, {
      revision: existing?.revision ?? task.revision ?? 1,
      values: { ...values },
    });
  }
  get(id: string) {
    const d = this.drafts.get(id);
    return d ? { revision: d.revision, values: { ...d.values } } : undefined;
  }
  remove(id: string) {
    this.drafts.delete(id);
  }
  clear() {
    this.drafts.clear();
  }
  get size() {
    return this.drafts.size;
  }
}
