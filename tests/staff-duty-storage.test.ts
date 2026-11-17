import { describe, expect, it, vi } from "vitest";
import { createEmptyDutyPlan } from "../src/staff-duty-model";
import { DutyPlanStorage, DUTY_STORAGE_KEY, dutyStorageKey } from "../src/staff-duty-storage";

const scope = { userId: "synthetic-user-a", projectId: "synthetic-project-a" };
function fixture() {
  const values = new Map<string, string>();
  const getItem = vi.fn((key: string) => values.get(key) ?? null);
  const setItem = vi.fn((key: string, value: string) => { values.set(key, value); });
  return { values, getItem, setItem, storage: new DutyPlanStorage({ getItem, setItem }, scope) };
}

describe("browser duty storage boundaries", () => {
  it("isolates accounts and institutions and never reads the old global preview", () => {
    const f = fixture();
    f.values.set(DUTY_STORAGE_KEY, "untrusted old global preview");
    expect(f.storage.read()).toBeNull();
    const saved = f.storage.save(createEmptyDutyPlan(), null);
    expect(f.storage.read()).toEqual(saved);
    expect(new DutyPlanStorage(f, { ...scope, userId: "synthetic-user-b" }).read()).toBeNull();
    expect(new DutyPlanStorage(f, { ...scope, projectId: "synthetic-project-b" }).read()).toBeNull();
    expect(f.getItem.mock.calls.every(([key]) => key !== DUTY_STORAGE_KEY)).toBe(true);
  });

  it("requires a verified nonempty scope and keeps key segments distinct", () => {
    expect(() => dutyStorageKey({ ...scope, userId: "" })).toThrow();
    expect(() => dutyStorageKey({ ...scope, projectId: " project " })).toThrow();
    expect(dutyStorageKey({ userId: "c", projectId: "a:b" })).not.toBe(dutyStorageKey({ userId: "b:c", projectId: "a" }));
  });

  it("rejects a copied envelope from another account without changing it", () => {
    const f = fixture(); f.storage.save(createEmptyDutyPlan(), null);
    const original = f.values.get(f.storage.key)!;
    const other = new DutyPlanStorage(f, { ...scope, userId: "synthetic-user-b" });
    f.values.set(other.key, original);
    expect(() => other.read()).toThrow();
    expect(f.values.get(other.key)).toBe(original);
  });

  it("preserves the latest saved plan when another editor submits a stale revision", () => {
    const f = fixture(); const first = f.storage.save(createEmptyDutyPlan(), null);
    const updated = { ...first.plan, year: first.plan.year + 1 };
    f.storage.save(updated, first.revision);
    const raw = f.values.get(f.storage.key);
    expect(() => f.storage.save(first.plan, first.revision)).toThrow("다른 창");
    expect(f.values.get(f.storage.key)).toBe(raw);
  });

  it.each(["{", JSON.stringify({ storageVersion: 999 }), JSON.stringify({ storageVersion: 2, ...scope, revision: "test", plan: {} })])("does not overwrite corrupt or unsupported saved data", raw => {
    const f = fixture(); f.values.set(f.storage.key, raw);
    expect(() => f.storage.save(createEmptyDutyPlan(), null)).toThrow();
    expect(f.values.get(f.storage.key)).toBe(raw);
    expect(f.setItem).not.toHaveBeenCalled();
  });

  it("reports quota failures without claiming a successful save", () => {
    const f = fixture(); f.setItem.mockImplementation(() => { throw new DOMException("synthetic quota", "QuotaExceededError"); });
    expect(() => f.storage.save(createEmptyDutyPlan(), null)).toThrow("저장하지 못했습니다");
    expect(f.storage.read()).toBeNull();
  });

  it("does not return a success receipt if another write wins before verification", () => {
    const f = fixture();
    f.setItem.mockImplementation((key, value) => { const data = JSON.parse(value); data.revision = "synthetic-other-write"; f.values.set(key, JSON.stringify(data)); });
    expect(() => f.storage.save(createEmptyDutyPlan(), null)).toThrow("다른 창");
  });

  it("serializes simultaneous tab writes and rejects the second stale base", async () => {
    const f = fixture(); let tail: Promise<unknown> = Promise.resolve();
    const locks = { request<T>(_name: string, action: () => T | Promise<T>): Promise<T> {
      const next = tail.then(action); tail = next.catch(() => {}); return next;
    } };
    const a = new DutyPlanStorage(f, scope, locks), b = new DutyPlanStorage(f, scope, locks);
    const first = a.saveExclusive(createEmptyDutyPlan(), null);
    const second = b.saveExclusive({ ...createEmptyDutyPlan(), year: 2030 }, null);
    const [one, two] = await Promise.allSettled([first, second]);
    expect(one.status).toBe("fulfilled"); expect(two.status).toBe("rejected");
    expect(a.read()?.plan.year).not.toBe(2030); expect(f.setItem).toHaveBeenCalledTimes(1);
  });

  it("rechecks identity after waiting for a lock and writes nothing after scope changes", async () => {
    const f = fixture(); let current = true, enter!: () => void;
    const locks = { async request<T>(_name: string, action: () => T | Promise<T>): Promise<T> {
      await new Promise<void>(resolve => { enter = resolve; }); return action();
    } };
    const storage = new DutyPlanStorage(f, scope, locks);
    const pending = storage.saveExclusive(createEmptyDutyPlan(), null, () => current);
    current = false; enter();
    await expect(pending).rejects.toThrow("계정 또는 기관");
    expect(f.setItem).not.toHaveBeenCalled();
  });

  it("keeps an exportable draft when Web Locks are unavailable", async () => {
    const f = fixture(); const storage = new DutyPlanStorage(f, scope, null), plan = createEmptyDutyPlan();
    await expect(storage.saveExclusive(plan, null)).rejects.toThrow("파일로 내보내");
    expect(f.setItem).not.toHaveBeenCalled(); expect(plan.tasks).toEqual([]);
  });
});
