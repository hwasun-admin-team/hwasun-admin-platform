import { array, bool, date, integer, malformed, member, record, string, timestamp, uuid } from "./staff-workflow-response";

export const relationKinds = { stage: "단계 연결", band: "관련 띠업무", dot: "점업무 참조" };
export const relationActions = { current: "현재 연결", linked: "연결", moved: "이동", unlinked: "연결 해제", materials: "연결 자료 변경" };
export type DutyRelationView = "history" | "current";
export type DutyRelationFilter = { childIndex?: number | null; occurrenceOn?: string | null };
const optionalText = (value: unknown) => value === null ? null : string(value);

function parseEndpoint(value: unknown) {
  if (value === null) return null;
  const row = record(value);
  return {
    sourceId: uuid(row.sourceId), sourceTitle: string(row.sourceTitle), targetId: uuid(row.targetId), targetTitle: string(row.targetTitle),
    sourceStepKey: optionalText(row.sourceStepKey), sourceStepTitle: optionalText(row.sourceStepTitle),
    targetStepKey: optionalText(row.targetStepKey), targetStepTitle: optionalText(row.targetStepTitle),
    dotKey: optionalText(row.dotKey), dotTitle: optionalText(row.dotTitle),
    childIndex: row.childIndex === null ? null : integer(row.childIndex, 0, 99), childTitle: optionalText(row.childTitle),
    occurrenceOn: date(row.occurrenceOn), wholeCase: bool(row.wholeCase),
  };
}
export type DutyRelationEndpoint = NonNullable<ReturnType<typeof parseEndpoint>>;

export function createDutyRelationHistoryApi(call: (rpc: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>) {
  return {
    async list(dutyId: string, view: DutyRelationView, cursor: string | null, filter: DutyRelationFilter) {
      const data = await call("portal_staff_duty_relation_history_v1", {
        p_duty_id: uuid(dutyId), p_view: view, p_cursor: cursor, p_filter: filter,
      });
      const items = array(data.items).map(value => {
        const row = record(value);
        const action = member(row.action, relationActions);
        const previous = parseEndpoint(row.previous), following = parseEndpoint(row.following);
        const occurredAt = row.occurredAt === null ? null : timestamp(row.occurredAt);
        if ((view === "current") !== (action === "current") || (action === "current") !== (occurredAt === null) ||
          (previous === null) !== (action === "current" || action === "linked") || (following === null) !== (action === "unlinked") ||
          !(previous?.sourceId === dutyId || previous?.targetId === dutyId || following?.sourceId === dutyId || following?.targetId === dutyId)) return malformed();
        return { cursor: string(row.cursor), kind: member(row.kind, relationKinds), action, previous, following, occurredAt, actorName: optionalText(row.actorName) };
      });
      const nextCursor = optionalText(data.nextCursor);
      if (items.length > 20 || new Set(items.map(item => item.cursor)).size !== items.length ||
        (nextCursor !== null && (items.length !== 20 || nextCursor !== items.at(-1)?.cursor || nextCursor === cursor))) return malformed();
      return { items, nextCursor };
    },
  };
}
export type DutyRelationHistoryApi = ReturnType<typeof createDutyRelationHistoryApi>;
