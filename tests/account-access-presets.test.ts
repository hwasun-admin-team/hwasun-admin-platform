import { describe, expect, it } from "vitest";
import { emptyAccessPermissions, parseAccessPermissions } from "../src/account-access-model";
import { accessPermissionPresets, buildAccessPresetPermissions, diffAccessPermissions, matchingAccessPreset, type AccessPresetId } from "../src/account-access-presets";

describe("minimum role permission drafts", () => {
  it.each(["education", "admin"] as const)("adds receiving without legacy inventory privileges to the %s default for eligible staff", id => {
    const draft = buildAccessPresetPermissions(id, "staff", "receive");
    expect(draft.inventory).toEqual({ read: false, write: false, delete: false, receive: true });
    expect(matchingAccessPreset(draft, "staff", "receive")?.id).toBe(id);
    const unconfirmed = buildAccessPresetPermissions(id, "staff", "none");
    expect(unconfirmed.inventory).toEqual(emptyAccessPermissions().inventory);
    expect(diffAccessPermissions(unconfirmed, draft, "staff")).toEqual([
      { category: "inventory", action: "receive", before: undefined, after: true },
    ]);
  });
  it("records the explicit team default and revocation as different states without adding a personal grant", () => {
    for (const team of ["education", "admin"] as const) {
      const draft = buildAccessPresetPermissions(team, "staff", "team-default");
      expect(draft.inventory).toEqual({ read: false, write: false, delete: false });
      expect(matchingAccessPreset(draft, "staff", "team-default")?.id).toBe(team);
      const denied = structuredClone(draft);
      denied.inventory.receive = false;
      expect(diffAccessPermissions(draft, denied, "staff")).toEqual([{ category: "inventory", action: "receive", before: undefined, after: false }]);
    }
  });
  it("allows education work with the enrollment prerequisites while leaving destructive and stock actions off", () => {
    const education = buildAccessPresetPermissions("education", "staff");
    expect(parseAccessPermissions(education, "staff")).toEqual(education);
    for (const category of ["programs", "learners", "enrollments"] as const) expect(education[category]).toEqual({ read: true, write: true, delete: false });
    expect(education.instructors).toEqual({ read: true, write: false, delete: false });
    expect(education.documents).toEqual({ read: true, write: false, delete: false });
    expect(education.inventory).toEqual({ read: false, write: false, delete: false });
  });

  it("allows stock administration without granting the full learner directory, enrollment or deletion", () => {
    const admin = buildAccessPresetPermissions("admin", "staff");
    expect(parseAccessPermissions(admin, "staff")).toEqual(admin);
    expect(admin.inventory).toEqual({ read: true, write: true, delete: false });
    for (const category of ["programs", "learners", "enrollments"] as const) expect(admin[category]).toEqual({ read: false, write: false, delete: false });
    expect(admin.instructors).toEqual({ read: true, write: false, delete: false });
    expect(Object.values(admin).some(row => row.delete)).toBe(false);
    expect(accessPermissionPresets.find(row => row.id === "admin")?.scopeNote).toContain("예산·회계나 결재 권한과는 별개");
  });

  it("keeps instructors read-only in their existing server-supported scope", () => {
    const teacher = buildAccessPresetPermissions("instructor", "instructor");
    expect(parseAccessPermissions(teacher, "instructor")).toEqual(teacher);
    expect(Object.entries(teacher).filter(([, actions]) => actions.read).map(([category]) => category)).toEqual(["programs", "enrollments", "documents"]);
    expect(Object.values(teacher).every(row => !row.write && !row.delete)).toBe(true);
    for (const [id, kind] of [["instructor", "staff"], ["education", "instructor"], ["admin", "instructor"]] as const) expect(() => buildAccessPresetPermissions(id, kind)).toThrow("현재 계정 종류에 맞는");
    expect(() => buildAccessPresetPermissions("owner" as AccessPresetId, "staff")).toThrow();
  });

  it("creates independent drafts without mutating preset definitions or another account's rights", () => {
    const first = buildAccessPresetPermissions("education", "staff"), second = buildAccessPresetPermissions("education", "staff");
    first.learners.delete = true;
    expect(second.learners.delete).toBe(false);
    expect(buildAccessPresetPermissions("education", "staff").learners.delete).toBe(false);
    expect(Object.isFrozen(accessPermissionPresets)).toBe(true);
    expect(accessPermissionPresets.every(Object.isFrozen)).toBe(true);
  });

  it("labels exact drafts and exposes additions or removals as custom settings", () => {
    const education = buildAccessPresetPermissions("education", "staff");
    expect(matchingAccessPreset(education, "staff")?.id).toBe("education");
    const extra = structuredClone(education); extra.learners.delete = true;
    expect(matchingAccessPreset(extra, "staff")).toBeNull();
    const less = structuredClone(education); less.documents.read = false;
    expect(matchingAccessPreset(less, "staff")).toBeNull();
    expect(matchingAccessPreset(emptyAccessPermissions(), "staff")).toBeNull();
    expect(matchingAccessPreset(buildAccessPresetPermissions("admin", "staff"), "staff")?.id).toBe("admin");
    expect(matchingAccessPreset(buildAccessPresetPermissions("instructor", "instructor"), "instructor")?.id).toBe("instructor");
  });

  it("previews added and removed actions deterministically without changing either draft", () => {
    const before = buildAccessPresetPermissions("education", "staff"), after = buildAccessPresetPermissions("admin", "staff");
    const originalBefore = structuredClone(before), originalAfter = structuredClone(after);
    const changes = diffAccessPermissions(before, after, "staff");
    expect(changes.filter(row => row.after)).toEqual([
      { category: "inventory", action: "read", before: false, after: true },
      { category: "inventory", action: "write", before: false, after: true },
    ]);
    expect(changes.filter(row => !row.after).map(row => `${row.category}.${row.action}`)).toEqual(["programs.read", "programs.write", "learners.read", "learners.write", "enrollments.read", "enrollments.write"]);
    expect(changes.some(row => row.category === "instructors" || row.category === "documents")).toBe(false);
    expect(diffAccessPermissions(before, before, "staff")).toEqual([]);
    expect(before).toEqual(originalBefore); expect(after).toEqual(originalAfter);
  });

  it("never turns invalid or instructor-incompatible drafts into a plausible role or change preview", () => {
    const invalid = buildAccessPresetPermissions("admin", "staff"); invalid.documents.write = true;
    expect(() => matchingAccessPreset(invalid, "staff")).toThrow();
    expect(() => diffAccessPermissions(emptyAccessPermissions(), invalid, "staff")).toThrow();
    expect(() => diffAccessPermissions(buildAccessPresetPermissions("education", "staff"), emptyAccessPermissions(), "instructor")).toThrow();
  });
});
