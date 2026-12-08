import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import { createEvidenceAccessApi, type EvidenceTarget } from "../src/staff-evidence-access";

const scope = { projectId: crypto.randomUUID(), userId: crypto.randomUUID() };
const original: EvidenceTarget = { source: "duty", parentId: crypto.randomUUID(), fileId: crypto.randomUUID() };

it("scopes every change to an original and reconciles only matching, authorized acknowledgements", async () => {
  const recipient = crypto.randomUUID();
  const saved = { visibility: "selected", recipientIds: [recipient], revision: 5, canManage: true };
  const rpc = vi.fn().mockResolvedValueOnce({ data: saved }).mockResolvedValueOnce({ data: { ...saved, recipientIds: [] } })
    .mockResolvedValueOnce({ error: { code: "40001" } });
  const api = createEvidenceAccessApi({rpc} as unknown as SupabaseClient,scope,() => true);
  const changed = vi.fn();
  const unsubscribe = api.subscribe(changed);
  await expect(api.save(original, "selected", [recipient,recipient], 4)).resolves.toEqual(saved);
  expect(changed).toHaveBeenCalledWith(original, "selected");
  expect(rpc).toHaveBeenCalledWith("portal_staff_evidence_access_v1", {
    p_project_id: scope.projectId, p_expected_actor_id: scope.userId, p_source: "duty", p_parent_id: original.parentId,
    p_file_id: original.fileId, p_action: "set", p_visibility: "selected", p_recipients: [recipient], p_expected_revision: 4,
  });
  await expect(api.save(original,"selected",[recipient],4)).rejects.toMatchObject({code:"unavailable"});
  await expect(api.save(original,"private",[],4)).rejects.toThrow("다른 변경");
  expect(rpc.mock.calls[2][1].p_recipients).toEqual([]);
  await expect(api.save(original,"selected",[],4)).rejects.toMatchObject({code:"invalid"});
  expect(rpc).toHaveBeenCalledTimes(3);
  expect(changed).toHaveBeenCalledTimes(1);
  unsubscribe();
});

it("drops an in-flight original or staff directory read when the actor scope changes", async () => {
  let active = true;
  const rpc = vi.fn().mockImplementation(async () => { active = false; return { data: [{ id: scope.userId, name: "합성 담당" }] }; });
  const api = createEvidenceAccessApi({rpc} as unknown as SupabaseClient,scope,() => active);
  await expect(api.people(original)).rejects.toMatchObject({code:"access"});
  await expect(api.get(original)).rejects.toMatchObject({code:"access"});
  expect(rpc).toHaveBeenCalledTimes(1);
});
