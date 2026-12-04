import { useEffect, useMemo, useReducer, useState } from "react";
import type { createStaffWorkflowMapApi } from "./staff-workflow-map-api";
import { mapBoardPositions, type MapBoardGroup } from "./staff-workflow-map-boards";
import { MapPositionCache } from "./staff-workflow-map-position-cache";
import type { WorkflowWhiteboardState } from "./staff-workflow-whiteboard";

export function useMapBoardPositions(api: ReturnType<typeof createStaffWorkflowMapApi>, groups: readonly MapBoardGroup[],
  headers: readonly WorkflowWhiteboardState[], authorizationSnapshot: object, tasks: object) {
  const cache = useMemo(() => new MapPositionCache(), [api, authorizationSnapshot, tasks]);
  const [tick, redraw] = useReducer((value: number) => value + 1, 0);
  const [failure, setFailure] = useState<{ cache: MapPositionCache; wanted: Pick<WorkflowWhiteboardState, "rootDutyId" | "revision">[]; message: string }>();
  const revisions = useMemo(() => new Map(headers.map(row => [row.rootDutyId, row.revision])), [headers]);
  const wanted = useMemo(() => {
    const ids = new Set(groups.flatMap(({group}) => group.nodes.map(node => node.dutyId)));
    return [...ids].filter(id => revisions.has(id)).sort().map(rootDutyId => ({rootDutyId, revision: revisions.get(rootDutyId)!}));
  }, [groups, revisions]);
  const loading = wanted.some(row => !cache.get(row.rootDutyId, row.revision));
  useEffect(() => {
    if (!loading) return;
    let current = true;
    void cache.load(wanted, api.loadPositions).then(() => {
      if (current) { setFailure(undefined); redraw(); }
    }, (cause: unknown) => {
      if (current) setFailure({cache, wanted, message: cause instanceof Error ? cause.message : "카드 위치를 불러오지 못했습니다."});
    });
    return () => { current = false; };
  }, [cache, api, wanted, loading]);
  const positions = useMemo(() => mapBoardPositions(groups, id => cache.get(id, revisions.get(id) ?? -1)?.values()),
    [groups, revisions, cache, tick]);
  return {positions, loading, error: loading && failure?.cache === cache && failure.wanted === wanted ? failure.message : "",
    accept: cache.accept.bind(cache)};
}
