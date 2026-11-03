import { seed, statuses, type State } from "./model";
export interface PortalRepository {
  load(): Promise<State>;
  save(state: State): Promise<void>;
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
  async save(state: State) {
    this.storage.setItem(storageKey, JSON.stringify(state));
  }
}
