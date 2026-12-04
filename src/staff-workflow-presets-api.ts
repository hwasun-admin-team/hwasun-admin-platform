import { reserveScopedDutyRequest } from "./shared-duty-request-key";
import { SharedDutyError, type SharedDuty, type SharedDutyScope } from "./shared-staff-duty-api";
import { array, integer, malformed, record, string, uuid } from "./staff-workflow-response";
import { validWorkflowMapNodeId } from "./staff-workflow-whiteboard";

export type WorkMapRegistrationItem = {
  id: string; title: string; dutyId: string; childIndex?: number | null; presetDutyRevision?: number;
};
export type WorkMapPreset = {
  id: string; title: string; revision: number; items: WorkMapRegistrationItem[]; unavailableCount: number;
};
type PresetPatch = { title?: string; nodeIds?: string[]; expectedDuties?: Record<string, number>; archive?: true };
type Call = (rpc: string, args?: Record<string, unknown>) => Promise<Record<string, unknown>>;
export const presetSelectionLimit = 100;

export function registrationSelection(items: readonly WorkMapRegistrationItem[], tasks: readonly SharedDuty[]) {
  const dutyRevisions = new Map(tasks.map(task => [task.id, task.revision]));
  const nodeIds: string[] = [], expectedDuties: Record<string, number> = {};
  const seen = new Set<string>();
  let stale = false;
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    nodeIds.push(item.id);
    if (item.childIndex == null) continue;
    const current = dutyRevisions.get(item.dutyId);
    const revision = item.presetDutyRevision ?? current;
    if (!revision || (current !== undefined && current !== revision) ||
      (Object.hasOwn(expectedDuties,item.dutyId) && expectedDuties[item.dutyId] !== revision)) stale = true;
    else expectedDuties[item.dutyId] = revision;
  }
  return { nodeIds, expectedDuties, stale };
}

function preset(input: unknown): WorkMapPreset {
  const row = record(input);
  const ids = array(row.nodeIds), rawItems = array(row.items), versions = record(row.expectedDuties);
  const unavailableCount = integer(row.unavailableCount, 0, presetSelectionLimit);
  if (new Set(ids).size !== ids.length || ids.length + unavailableCount > presetSelectionLimit || rawItems.length !== ids.length) return malformed();
  const items = rawItems.map((v,i) => {
    const member = record(v), id = member.nodeId;
    if (!validWorkflowMapNodeId(id) || id !== ids[i]) return malformed();
    const dutyId = id.slice(5).split("/")[0];
    const index = /\/child:(\d+)/.exec(id);
    return { id, title: string(member.title), dutyId, ...(index && {
      childIndex: Number(index[1]), presetDutyRevision: integer(versions[dutyId],1,Number.MAX_SAFE_INTEGER)
    }) };
  });
  if (Object.keys(versions).some(key => !items.some(item => item.dutyId === key && item.childIndex != null))) return malformed();
  return { id: uuid(row.id), title: string(row.title), revision: integer(row.revision,1,Number.MAX_SAFE_INTEGER), items, unavailableCount };
}

export function createWorkMapPresetApi(scope: SharedDutyScope, call: Call) {
  async function save(previous: WorkMapPreset | null, patch: PresetPatch) {
    const reservation = await reserveScopedDutyRequest(scope,"hwasun.staff-workflow-map-presets.v1.", {
      presetId: previous?.id ?? null, revision: previous?.revision ?? 0, patch
    });
    // Derive a new preset's id from the reserved command so replay survives reload and a lost response.
    const id = previous?.id ?? reservation.id;
    try {
      const result = await call("portal_staff_workflow_map_preset_save_v1", {
        p_request_id: reservation.id, p_preset_id:id, p_expected_revision:previous?.revision ?? 0, p_patch:patch
      });
      if (result.id !== id) return malformed();
      reservation.release();
      return id;
    } catch (cause) {
      if (cause instanceof SharedDutyError && cause.code === "invalid") reservation.release();
      throw cause;
    }
  }
  return {
    async list() {
      const result = await call("portal_staff_workflow_map_presets_v1");
      const rows = array(result.presets).map(preset);
      if (new Set(rows.map(row => row.id)).size !== rows.length) return malformed();
      return rows;
    },
    saveSelection(previous: WorkMapPreset | null, items: readonly WorkMapRegistrationItem[], tasks: readonly SharedDuty[], title?: string) {
      const selection = registrationSelection(items,tasks);
      if (!selection.nodeIds.length || selection.nodeIds.length > presetSelectionLimit ||
        selection.nodeIds.some(id => !validWorkflowMapNodeId(id))) throw new SharedDutyError("invalid", "업무를 1개에서 100개까지 선택해 주세요.");
      if (selection.stale) throw new SharedDutyError("invalid", "변경된 하위업무가 있습니다. 프리셋을 다시 불러와 주세요.");
      const patch: PresetPatch = { nodeIds:selection.nodeIds, expectedDuties:selection.expectedDuties };
      if (!previous || title !== undefined) patch.title = presetTitle(title ?? "");
      return save(previous,patch);
    },
    rename: (previous: WorkMapPreset, title: string) => save(previous,{ title:presetTitle(title) }),
    archive: (previous: WorkMapPreset) => save(previous,{ archive:true })
  };
}

function presetTitle(value: string) {
  const title = value.trim();
  if (!title || [...title].length > 120) throw new SharedDutyError("invalid", "프리셋 이름을 1자에서 120자까지 입력해 주세요.");
  return title;
}
