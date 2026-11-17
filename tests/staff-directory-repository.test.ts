import { expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { SupabaseStaffDirectoryRepository } from "../src/staff-directory-repository";
import type { StaffDirectoryCommand, StaffDirectorySnapshot } from "../src/staff-directory-types";

const actorId = "b1000000-0000-4000-8000-000000000001";
const projectId = "b2000000-0000-4000-8000-000000000001";
const recordId = "b3000000-0000-4000-8000-000000000001";
const requestId = "b4000000-0000-4000-8000-000000000001";
const scope = { userId: actorId, projectId };
const snapshot = (): StaffDirectorySnapshot => ({ contractVersion: "staff-directory-1", actorId, projectId, staff: [] });
const command = (): StaffDirectoryCommand => ({ type: "saveStaff", id: recordId, expectedRevision: 0, data: { employeeNumber: "SYNTHETIC-001", name: "합성 직원", department: "합성 부서", position: "", hireDate: null, email: "staff@example.invalid", phone: "", notes: "", status: "unknown" } });
const receipt = () => ({ contractVersion: "staff-directory-1", requestId, saved: true, id: recordId, revision: 1, imported: 0, skipped: 0 });
const deferred = <T>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r; }); return { resolve, promise }; };

function fixture() {
  const getUser = vi.fn(async (): Promise<{ data: { user: { id: string } | null }; error: unknown }> => ({ data: { user: { id: actorId } }, error: null }));
  const rpc = vi.fn(async (name: string, _args: unknown): Promise<{ data: unknown; error: unknown }> => ({ data: name.endsWith("_read") ? snapshot() : receipt(), error: null }));
  const repository = new SupabaseStaffDirectoryRepository({ auth: { getUser }, rpc } as unknown as SupabaseClient);
  return { repository, getUser, rpc };
}

it("binds read and write RPCs to the selected institution and freshly verifies the account twice", async () => {
  const f = fixture();
  expect(await f.repository.read(scope)).toEqual(snapshot());
  expect(f.rpc).toHaveBeenNthCalledWith(1, "portal_staff_directory_read", { p_project_id: projectId, p_expected_actor_id: actorId });
  expect(await f.repository.command(scope, command(), requestId)).toEqual(receipt());
  expect(f.rpc).toHaveBeenNthCalledWith(2, "portal_staff_directory_command", { p_project_id: projectId, p_expected_actor_id: actorId, p_request_id: requestId, p_command: command() });
  expect(f.getUser).toHaveBeenCalledTimes(4);
});

it("refuses another or missing authenticated actor before reaching private RPCs", async () => {
  const f = fixture();
  f.getUser.mockResolvedValueOnce({ data: { user: { id: recordId } }, error: null });
  await expect(f.repository.read(scope)).rejects.toMatchObject({ denied: true });
  f.getUser.mockResolvedValueOnce({ data: { user: null }, error: null });
  await expect(f.repository.command(scope, command(), requestId)).rejects.toMatchObject({ denied: true, uncertain: false });
  expect(f.rpc).not.toHaveBeenCalled();
});

it("snapshots submitted command and scope before awaiting authentication", async () => {
  const f = fixture(), gate = deferred<Awaited<ReturnType<typeof f.getUser>>>();
  f.getUser.mockImplementationOnce(() => gate.promise);
  const selected = { ...scope }, input = command();
  const pending = f.repository.command(selected, input, requestId);
  selected.projectId = recordId;
  if (input.type === "saveStaff") input.data.name = "합성 후속 입력";
  gate.resolve({ data: { user: { id: actorId } }, error: null });
  await pending;
  expect(f.rpc.mock.calls[0][1]).toEqual({ p_project_id: projectId, p_expected_actor_id: actorId, p_request_id: requestId, p_command: command() });
});

it.each([
  { projectId: recordId },
  { actorId: recordId },
  { contractVersion: "unrecognized-staff-contract" },
  { staff: null },
])("rejects mismatched or malformed private snapshots: %j", async mismatch => {
  const f = fixture();
  f.rpc.mockResolvedValueOnce({ data: { ...snapshot(), ...mismatch }, error: null });
  await expect(f.repository.read(scope)).rejects.toBeInstanceOf(Error);
});

it("keeps uncertain writes distinct from a denied request or version conflict", async () => {
  const f = fixture();
  f.rpc.mockRejectedValueOnce(new Error("synthetic offline"));
  await expect(f.repository.command(scope, command(), requestId)).rejects.toMatchObject({ uncertain: true, denied: false });
  f.rpc.mockResolvedValueOnce({ data: null, error: { code: "42501" } });
  await expect(f.repository.command(scope, command(), requestId)).rejects.toMatchObject({ uncertain: false, denied: true });
  f.rpc.mockResolvedValueOnce({ data: null, error: { code: "40001" } });
  await expect(f.repository.command(scope, command(), requestId)).rejects.toMatchObject({ uncertain: false, conflict: true });
});

it("does not label an acknowledgement for another request as a saved record", async () => {
  const f = fixture();
  f.rpc.mockResolvedValueOnce({ data: { ...receipt(), requestId: recordId }, error: null });
  await expect(f.repository.command(scope, command(), requestId)).rejects.toMatchObject({ uncertain: true });
});

it("hides a private response when authentication changes after the RPC", async () => {
  const f = fixture();
  f.getUser.mockResolvedValueOnce({ data: { user: { id: actorId } }, error: null }).mockResolvedValueOnce({ data: { user: { id: recordId } }, error: null });
  await expect(f.repository.command(scope, command(), requestId)).rejects.toMatchObject({ denied: true, uncertain: true });
});

it("keeps a returned temporary authentication failure distinct from revoked access before reading", async () => {
  const f = fixture();
  f.getUser.mockResolvedValueOnce({ data: { user: null }, error: { name: "AuthRetryableFetchError", status: 503 } });
  await expect(f.repository.read(scope)).rejects.toMatchObject({ denied: false, uncertain: false });
  expect(f.rpc).not.toHaveBeenCalled();
});

it("rejects a missing session before sending any private request", async () => {
  const f = fixture();
  f.getUser.mockResolvedValueOnce({ data: { user: null }, error: { name: "AuthSessionMissingError", status: 400 } });
  await expect(f.repository.read(scope)).rejects.toMatchObject({ denied: true, uncertain: false });
  expect(f.rpc).not.toHaveBeenCalled();
});

it("retains an uncertain write when authentication recheck is temporarily unavailable", async () => {
  const f = fixture();
  f.getUser.mockResolvedValueOnce({ data: { user: { id: actorId } }, error: null })
    .mockResolvedValueOnce({ data: { user: null }, error: { name: "AuthRetryableFetchError", status: 503 } });
  await expect(f.repository.command(scope, command(), requestId)).rejects.toMatchObject({ denied: false, uncertain: true });
  expect(f.rpc).toHaveBeenCalledTimes(1);
});

it("revokes private access if the session expires after a possible write", async () => {
  const f = fixture();
  f.getUser.mockResolvedValueOnce({ data: { user: { id: actorId } }, error: null })
    .mockResolvedValueOnce({ data: { user: null }, error: { name: "AuthApiError", status: 401 } });
  await expect(f.repository.command(scope, command(), requestId)).rejects.toMatchObject({ denied: true, uncertain: true });
  expect(f.rpc).toHaveBeenCalledTimes(1);
});
