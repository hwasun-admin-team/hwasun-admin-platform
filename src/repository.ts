import { isPortalState } from "./state-validation";
import type { Command } from "./commands";
import { seed, type State } from "./model";
export const sharedPortalTables = ["tasks", "feedback", "decisions", "phases", "reviews", "replies"] as const;
export type SharedPortalTable = typeof sharedPortalTables[number];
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
    const invalid = () =>
      new Error(
        "저장된 시제품 자료를 읽을 수 없습니다. 기존 자료는 덮어쓰지 않았습니다.",
      );
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      throw invalid();
    }
    if (!isPortalState(value)) throw invalid();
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
