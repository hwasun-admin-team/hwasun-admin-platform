import type { Command } from "./commands";
import { seed, statuses, type State } from "./model";
export interface PortalRepository {
  load(): Promise<State>;
  execute(command: Command): Promise<void>;
}
export const storageKey = "hwasun-portal-demo-v1";
export class BrowserRepository implements PortalRepository {
  constructor(private storage: Pick<Storage, "getItem" | "setItem">) {}
  async load(): Promise<State> {
    const raw = this.storage.getItem(storageKey);
    if (!raw) return structuredClone(seed);
    const value = JSON.parse(raw) as State;
    if (
      value.schemaVersion !== 1 ||
      !Array.isArray(value.tasks) ||
      !Array.isArray(value.feedback) ||
      !Array.isArray(value.decisions) ||
      !value.tasks.every(
        (t) =>
          typeof t.id === "string" &&
          typeof t.title === "string" &&
          typeof t.phase === "string" &&
          typeof t.owner === "string" &&
          typeof t.blocked === "string" &&
          statuses.includes(t.status),
      ) ||
      !value.feedback.every(
        (f) =>
          [
            "id",
            "page",
            "version",
            "target",
            "description",
            "kind",
            "author",
            "createdAt",
          ].every(
            (k) =>
              typeof (f as unknown as Record<string, unknown>)[k] === "string",
          ) && statuses.includes(f.status),
      ) ||
      !value.decisions.every(
        (d) =>
          typeof d.id === "string" &&
          typeof d.title === "string" &&
          typeof d.detail === "string" &&
          typeof d.resolved === "boolean",
      )
    )
      throw new Error(
        "저장된 시제품 자료를 읽을 수 없습니다. 기존 자료는 덮어쓰지 않았습니다.",
      );
    return value;
  }

  async execute(command: Command) {
    const state = await this.load();
    if (command.type === "task")
      state.tasks = state.tasks.map((t) =>
        t.id === command.id
          ? { ...t, ...command.patch, revision: (t.revision ?? 1) + 1 }
          : t,
      );
    if (command.type === "feedback") {
      if (state.feedback.some((f) => f.id === command.item.id)) return;
      state.feedback.unshift(command.item);
    }
    if (command.type === "status")
      state.feedback = state.feedback.map((f) =>
        f.id === command.id
          ? { ...f, status: command.status, revision: (f.revision ?? 1) + 1 }
          : f,
      );
    if (command.type === "review")
      state.feedback = state.feedback.map((f) =>
        f.id === command.feedback.id
          ? {
              ...f,
              result: command.result,
              verifiedVersion: command.version,
              status: command.result === "통과" ? "완료" : "개발",
            }
          : f,
      );
    if (command.type === "reply")
      state.replies = [
        ...(state.replies ?? []),
        {
          id: command.id,
          feedbackId: command.feedbackId,
          author: "체험 참여자",
          body: command.body,
        },
      ];
    if (command.type === "decision")
      state.decisions = state.decisions.map((d) =>
        d.id === command.id
          ? {
              ...d,
              resolved: command.resolved,
              revision: (d.revision ?? 1) + 1,
            }
          : d,
      );
    await this.save(state);
  }
  async save(state: State) {
    this.storage.setItem(storageKey, JSON.stringify(state));
  }
}
