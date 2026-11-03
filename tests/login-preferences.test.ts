import { describe, expect, it } from "vitest";
import {
  readRememberedEmail,
  saveRememberedEmail,
  rememberedEmailKey,
} from "../src/login-preferences";
function storage() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => {
      data.set(k, v);
    },
    removeItem: (k: string) => {
      data.delete(k);
    },
  };
}
describe("opt-in email only", () => {
  it("starts empty and does not save without consent", () => {
    const s = storage();
    expect(readRememberedEmail(s)).toBe("");
    saveRememberedEmail(s, "person@example.invalid", false);
    expect(s.data.size).toBe(0);
  });
  it("saves only trimmed email with consent", () => {
    const s = storage();
    expect(saveRememberedEmail(s, " person@example.invalid ", true)).toBe(true);
    expect([...s.data]).toEqual([
      [rememberedEmailKey, "person@example.invalid"],
    ]);
    expect(readRememberedEmail(s)).toBe("person@example.invalid");
  });
  it("unchecking removes old saved email", () => {
    const s = storage();
    saveRememberedEmail(s, "a@example.invalid", true);
    saveRememberedEmail(s, "b@example.invalid", false);
    expect(readRememberedEmail(s)).toBe("");
  });
  it("invalid and oversized saved values are not loaded", () => {
    const s = storage();
    for (const value of ["not an email", "x".repeat(255) + "@x.test"]) {
      s.setItem(rememberedEmailKey, value);
      expect(readRememberedEmail(s)).toBe("");
    }
  });
  it("storage denial never crashes login", () => {
    const denied = {
      getItem: () => {
        throw new Error();
      },
      setItem: () => {
        throw new Error();
      },
      removeItem: () => {
        throw new Error();
      },
    };
    expect(readRememberedEmail(denied)).toBe("");
    expect(saveRememberedEmail(denied, "a@example.invalid", true)).toBe(false);
    expect(saveRememberedEmail(denied, "", false)).toBe(false);
  });
});
