import { expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { SupabaseHrRepository, HrCloudError } from "../src/hr-repository";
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
