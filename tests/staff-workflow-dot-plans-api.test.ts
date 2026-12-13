import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import { createStaffWorkflowApi } from "../src/staff-workflow-api";

const scope = { projectId: crypto.randomUUID(), userId: crypto.randomUUID() };
const empty = { data: { rows: [] }, error: null };

it("shares only simultaneous own-list reads, never a later refresh, another scope or calendar mode", async () => {
  let finish!: (result: typeof empty) => void;
  const rpc = vi.fn(async (_name: string, _args: Record<string, unknown>) => empty)
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const client = { rpc } as unknown as SupabaseClient;
  const api = createStaffWorkflowApi(client, scope, () => true).dotPlans;
  const other = createStaffWorkflowApi(client, { ...scope, projectId: crypto.randomUUID() }, () => true).dotPlans;
  const calendar = api.mine();
  const inbox = api.mine();
  expect(rpc).toHaveBeenCalledTimes(1);
  const separate = [other.mine(), api.calendar()];
  expect(rpc).toHaveBeenCalledTimes(3);
  await Promise.resolve();
  const fresh = api.mine();
  expect(rpc).toHaveBeenCalledTimes(4);
  await expect(fresh).resolves.toEqual([]);
  finish(empty);
  await expect(Promise.all([calendar, inbox, ...separate])).resolves.toEqual([[], [], [], []]);
  expect(rpc.mock.calls.map(([, args]) => args.p_mode)).toEqual(["mine", "mine", "calendar", "mine"]);
});

it("preserves the session guard and lets both consumers retry after a failed read", async () => {
  let active = true;
  const rpc = vi.fn(async () => empty).mockRejectedValueOnce(new Error("offline"));
  const api = createStaffWorkflowApi({ rpc } as unknown as SupabaseClient, scope, () => active).dotPlans;
  const results = await Promise.allSettled([api.mine(), api.mine()]);
  expect(results.map(result => result.status)).toEqual(["rejected", "rejected"]);
  expect(rpc).toHaveBeenCalledTimes(1);
  await expect(api.mine()).resolves.toEqual([]);
  const pending = api.mine();
  active = false;
  const stale = api.mine();
  await expect(pending).rejects.toMatchObject({ code: "access" });
  await expect(stale).rejects.toMatchObject({ code: "access" });
  expect(rpc).toHaveBeenCalledTimes(3);
});
