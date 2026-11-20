import { expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { SupabaseHrRepository, HrCloudError } from "../src/hr-repository";
import { SupabaseStaffDirectoryRepository } from "../src/staff-directory-repository";
import type { StaffRecord } from "../src/staff-directory-types";
const scope = { userId: "synthetic-user", projectId: "synthetic-project" };
function fixture() {
  const getUser = vi
    .fn()
    .mockResolvedValue({ data: { user: { id: scope.userId } }, error: null });
  const rpc = vi.fn().mockResolvedValue({ data: { saved: true }, error: null });
  return {
    getUser,
    rpc,
    repo: new SupabaseHrRepository({
      auth: { getUser },
      rpc,
    } as unknown as SupabaseClient),
  };
}
it("checks the same verified account before and after RPC and validates write acknowledgement", async () => {
  const f = fixture();
  await f.repo.command(scope, "request", { type: "bootstrap" });
  expect(f.getUser).toHaveBeenCalledTimes(2);
  expect(f.rpc).toHaveBeenCalledWith("portal_hr_command", {
    p_project_id: scope.projectId,
    p_expected_actor_id: scope.userId,
    p_request_id: "request",
    p_command: { type: "bootstrap" },
  });
  f.rpc.mockResolvedValueOnce({ data: {}, error: null });
  await expect(f.repo.command(scope, "request", {})).rejects.toMatchObject({
    uncertain: true,
  });
});
it("blocks account mismatch and preserves uncertain mutation results for retry", async () => {
  const f = fixture();
  f.getUser.mockResolvedValueOnce({
    data: { user: { id: "other" } },
    error: null,
  });
  await expect(f.repo.command(scope, "request", {})).rejects.toMatchObject({
    denied: true,
  });
  expect(f.rpc).not.toHaveBeenCalled();
  f.rpc.mockRejectedValueOnce(new Error("network"));
  await expect(f.repo.command(scope, "request", {})).rejects.toMatchObject({
    uncertain: true,
  });
  f.rpc.mockResolvedValueOnce({ data: null, error: { code: "42501" } });
  await expect(f.repo.command(scope, "request", {})).rejects.toBeInstanceOf(
    HrCloudError,
  );
});

it("offers unique active roster accounts with a travel profile and uses the identity saved by the HR command", async () => {
  const f = fixture(), stamp = "2026-01-01T00:00:00Z";
  const person = (userId: string) => ({ userId, name: "인사 성명", position: "인사 직위", department: "인사 부서" });
  const directory = ["linked", "duplicate", "former", "archived", "profile-only"].map(person);
  const read = () => ({ data: { ...scope, actorId: scope.userId, hr: true, admin: true, coordinator: false,
    profiles: [], directory, grants: [], leaves: [], trips: [], roles: [] }, error: null });
  const row = (userId: string | null, status: StaffRecord["data"]["status"] = "active", archivedAt: string | null = null): StaffRecord => ({
    id: "synthetic-record", accountUserId: userId, revision: 1, source: null, archivedAt,
    updatedAt: stamp, updatedBy: scope.userId, data: { employeeNumber: "SYNTHETIC", name: "명부 성명", position: "명부 직위", department: "명부 부서", email: "", hireDate: null, phone: "", notes: "", status },
  });
  const list = vi.spyOn(SupabaseStaffDirectoryRepository.prototype, "read").mockResolvedValueOnce({
    contractVersion: "staff-directory-1", projectId: scope.projectId, actorId: scope.userId,
    staff: [row("linked"), row("roster-only"), row(null), row("duplicate"), row("duplicate"), row("former", "inactive"), row("archived", "active", stamp)],
  });
  try {
    f.rpc.mockResolvedValueOnce(read());
    const result = await f.repo.read(scope);
    expect(result.directory).toEqual([person("linked")]);
    expect(result.tripDirectoryNotices?.join(" ")).toMatch(/직원 명부에만/);
    expect(result.tripDirectoryNotices?.join(" ")).toMatch(/직원 명부와 다른/);
    expect(result.tripDirectoryNotices?.join(" ")).toMatch(/계정 연결이 없거나 중복/);
    const ordinary = read();
    ordinary.data.hr = false;
    f.rpc.mockResolvedValueOnce(ordinary);
    expect((await f.repo.read(scope)).directory).toEqual(directory);
    expect(list).toHaveBeenCalledTimes(1);
  } finally { list.mockRestore(); }
});
