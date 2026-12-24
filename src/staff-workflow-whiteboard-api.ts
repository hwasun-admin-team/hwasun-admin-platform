import { opsDate, opsUUID } from "./operations-model";
import { reserveScopedDutyRequest } from "./shared-duty-request-key";
import { SharedDutyError, type SharedDutyScope } from "./shared-staff-duty-api";
import { array, bool, integer, malformed, record, string, uuid } from "./staff-workflow-response";
import type { WorkflowMapCase, WorkflowMapRelatedBand } from "./staff-workflow-map";
import {
  mapRegistrationBounds, validWorkflowMapNodeId, type WorkflowMapRegistration, type WorkflowMapRegisterPeriod,
  type WorkflowWhiteboardPatch, type WorkflowWhiteboardPosition, type WorkflowWhiteboardState,
} from "./staff-workflow-whiteboard";

type Call = (rpc: string, args?: Record<string, unknown>) => Promise<Record<string, unknown>>;
const version = (value: unknown, min = 1) => integer(value, min, Number.MAX_SAFE_INTEGER);
const validCoordinate = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && Math.abs(n) <= 1_000_000;
function invalid(message: string): never { throw new SharedDutyError("invalid", message); }
function nodeId(input: unknown) { return validWorkflowMapNodeId(input) ? input : malformed(); }
function position(input: unknown): WorkflowWhiteboardPosition {
  const p = record(input);
  if (!validCoordinate(p.x) || !validCoordinate(p.y)) return malformed();
  return { nodeId: nodeId(p.nodeId), x: p.x, y: p.y };
}

function parseBoardPositions(input: unknown) {
  const positions = array(input).map(position);
  if (new Set(positions.map(p => p.nodeId)).size !== positions.length) return malformed();
  return positions;
}
export function parseBoardHeader(input: unknown): WorkflowWhiteboardState {
  const r = record(input);
  return { rootDutyId: uuid(r.rootDutyId), title: r.title === null ? null : string(r.title),
    revision: version(r.revision, 0), canEdit: bool(r.canEdit), positions: [] };
}
export function parseWhiteboardState(input: unknown): WorkflowWhiteboardState {
  const r = record(input);
  return { ...parseBoardHeader(r), positions: parseBoardPositions(r.positions) };
}

export function parseRelatedBand(input: unknown): WorkflowMapRelatedBand {
  const r = record(input);
  const fileIds = array(r.fileIds).map(uuid);
  if (r.sourceCaseId === r.targetCaseId || new Set(fileIds).size !== fileIds.length) return malformed();
  return { id: uuid(r.id), sourceCaseId: uuid(r.sourceCaseId), targetCaseId: uuid(r.targetCaseId),
    revision: version(r.revision), fileIds, canEdit: bool(r.canEdit) };
}

function boardPatch(patch: WorkflowWhiteboardPatch): WorkflowWhiteboardPatch {
  const normalized: WorkflowWhiteboardPatch = {};
  if (patch.title !== undefined) {
    const title = patch.title?.trim() || null;
    if (title && [...title].length > 120) invalid("업무 묶음 이름을 120자 안으로 입력해 주세요.");
    normalized.title = title;
  }
  if (patch.reset) normalized.reset = true;
  if (patch.positions?.length) {
    const positions = patch.positions;
    if (positions.length > 500 || new Set(positions.map(p => p.nodeId)).size !== positions.length ||
        positions.some(p => !validWorkflowMapNodeId(p.nodeId) || !validCoordinate(p.x) || !validCoordinate(p.y)))
      invalid("이동한 업무 카드와 위치를 다시 확인해 주세요.");
    normalized.positions = positions.map(({ nodeId, x, y, dutyRevision }) => {
      if (nodeId.includes("/child:") && dutyRevision === undefined) invalid("체크 항목 위치를 저장하려면 최신 캘린더에서 다시 선택해 주세요.");
      return { nodeId, x, y, ...(dutyRevision === undefined ? {} : { dutyRevision: version(dutyRevision) }) };
    }).sort((a, b) => a.nodeId.localeCompare(b.nodeId));
  }
  if (!Object.keys(normalized).length) invalid("저장할 이름이나 카드 위치를 선택해 주세요.");
  return normalized;
}

function registration(result: Record<string, unknown>, selected: readonly string[], bounds: { from: string; to: string }): WorkflowMapRegistration {
  const created = array(result.created).map(input => {
    const row = record(input);
    return { nodeId: nodeId(row.nodeId), dutyId: uuid(row.dutyId) };
  });
  const covered = array(result.covered).map(input => {
    const row = record(input);
    return { nodeId: nodeId(row.nodeId), byNodeId: nodeId(row.byNodeId) };
  });
  const createdNodes = new Set(created.map(row => row.nodeId));
  const reported = new Set([...createdNodes, ...covered.map(row => row.nodeId)]);
  if (!created.length || created.length + covered.length !== selected.length || reported.size !== selected.length ||
      selected.some(id => !reported.has(id)) || covered.some(row => !createdNodes.has(row.byNodeId) || !row.nodeId.startsWith(row.byNodeId + "/")) ||
      new Set(created.map(row => row.dutyId)).size !== created.length ||
      result.startOn !== bounds.from || result.dueOn !== bounds.to) return malformed();
  return { startOn: bounds.from, dueOn: bounds.to, created, covered };
}

export function createWorkflowWhiteboardApi(scope: SharedDutyScope, call: Call) {
  // Release a receipt only after validating the server's reply. A lost response reuses the exact same command.
  async function mutate<T>(name: string, args: Record<string, unknown>, read: (raw: Record<string, unknown>) => T, requestId?: string) {
    const request = await reserveScopedDutyRequest(scope, "hwasun." + name + ".", args, requestId);
    try {
      const result = read(await call(name, { ...args, p_request_id: request.id }));
      request.release();
      return result;
    } catch (error) {
      if (error instanceof SharedDutyError && error.code === "invalid") request.release();
      throw error;
    }
  }
  return {
    async whiteboard(rootDutyId: string) {
      const state = parseWhiteboardState(await call("portal_staff_workflow_whiteboard_v1", { p_root_duty_id: uuid(rootDutyId) }));
      if (state.rootDutyId !== rootDutyId) return malformed();
      return state;
    },
    async saveWhiteboard(rootDutyId: string, expectedRevision: number, patch: WorkflowWhiteboardPatch, requestId?: string) {
      const args = { p_root_duty_id: uuid(rootDutyId), p_expected_revision: version(expectedRevision, 0), p_patch: boardPatch(patch) };
      return mutate("portal_staff_workflow_whiteboard_save_v1", args, raw => {
        const state = parseWhiteboardState(raw);
        if (state.rootDutyId !== rootDutyId || state.revision < expectedRevision) return malformed();
        return state;
      }, requestId);
    },
    async loadPositions(rootIds: readonly string[]) {
      const roots = [...new Set(rootIds.map(uuid))];
      if (!roots.length) return [];
      if (roots.length > 128) invalid("배치할 업무 묶음을 다시 선택해 주세요.");
      const data = await call("portal_staff_workflow_map_positions_v1", { p_root_ids: roots });
      const seen = new Set<string>();
      const requested = new Set(roots);
      return array(data.boards).map(item => {
        const row = record(item);
        const rootDutyId = uuid(row.rootDutyId);
        if (seen.has(rootDutyId) || !requested.has(rootDutyId)) return malformed();
        seen.add(rootDutyId);
        return { rootDutyId, revision: version(row.revision), positions: parseBoardPositions(row.positions) };
      });
    },
    async saveWhiteboardPatch(rootDutyId: string, expectedRevision: number, patch: WorkflowWhiteboardPatch, requestId?: string) {
      const args = { p_root_duty_id: uuid(rootDutyId), p_expected_revision: version(expectedRevision, 0), p_patch: boardPatch(patch) };
      return mutate("portal_staff_workflow_whiteboard_save_v2", args, raw => {
        const state = parseBoardHeader(raw);
        const replayed = bool(raw.replayed);
        if (state.rootDutyId !== rootDutyId || state.revision <= expectedRevision ||
            (!replayed && state.revision !== expectedRevision + 1)) return malformed();
        return { ...state, replayed };
      }, requestId);
    },
    async register(nodeIds: readonly string[], period: WorkflowMapRegisterPeriod, anchorOn: string,
      expectedDuties: Readonly<Record<string, number>> = {}, requestId?: string) {
      const selected = [...new Set(nodeIds)].sort();
      if (!selected.length || selected.length > 100 || selected.some(id => !validWorkflowMapNodeId(id)))
        invalid("등록할 업무를 1개에서 100개까지 선택해 주세요.");
      const bounds = mapRegistrationBounds(period, anchorOn);
      if (!bounds || !opsDate(bounds.from) || !opsDate(bounds.to)) invalid("등록할 날짜와 기간을 확인해 주세요.");
      const revisions: Record<string, number> = {};
      for (const id of selected) {
        const dutyId = id.slice("duty:".length).split("/")[0];
        if (Object.hasOwn(expectedDuties, dutyId)) revisions[dutyId] = version(expectedDuties[dutyId]);
        else if (id.includes("/child:")) invalid("캘린더를 새로고침한 뒤 체크 항목을 다시 선택해 주세요.");
      }
      const args = { p_node_ids: selected, p_period: period, p_anchor_on: anchorOn, p_expected_duties: revisions };
      return mutate("portal_staff_workflow_map_register_v1", args, r => registration(r, selected, bounds), requestId);
    },
    async saveRelatedBand(source: WorkflowMapCase, target: WorkflowMapCase, fileIds: readonly string[], previous?: WorkflowMapRelatedBand) {
      if (source.id === target.id || previous && (source.id !== previous.sourceCaseId || target.id !== previous.targetCaseId))
        invalid("연결할 서로 다른 띠 업무를 다시 선택해 주세요.");
      const args = { p_source_case_id: uuid(source.id), p_target_case_id: uuid(target.id),
        p_source_revision: version(source.revision), p_target_revision: version(target.revision),
        p_file_ids: [...new Set(fileIds)].map(uuid).sort(), p_link_id: previous ? uuid(previous.id) : null,
        p_link_revision: previous ? version(previous.revision) : 0, p_remove: false };
      return mutate("portal_staff_workflow_map_related_v1", args, r => {
        const id = uuid(r.id);
        if (previous && id !== previous.id) return malformed();
        return { id };
      });
    },
    async removeRelatedBand(link: WorkflowMapRelatedBand) {
      const args = { p_source_case_id: uuid(link.sourceCaseId), p_target_case_id: uuid(link.targetCaseId),
        p_source_revision: null, p_target_revision: null, p_file_ids: [], p_link_id: uuid(link.id), p_link_revision: version(link.revision), p_remove: true };
      return mutate("portal_staff_workflow_map_related_v1", args, r => {
        if (r.id !== link.id || !opsUUID(r.id)) return malformed();
        return { id: r.id };
      });
    },
  };
}
