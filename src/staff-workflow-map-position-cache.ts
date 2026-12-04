import type { WorkflowWhiteboardPatch, WorkflowWhiteboardPosition, WorkflowWhiteboardState } from "./staff-workflow-whiteboard";

type Revision = Pick<WorkflowWhiteboardState, "rootDutyId" | "revision">;
type BoardPage = Revision & { positions: WorkflowWhiteboardPosition[] };
type ReadBatch = (roots: readonly string[]) => Promise<BoardPage[]>;
type Entry = { revision: number; points: Map<string, WorkflowWhiteboardPosition> };
const batchSize = 128;

// Scoped to a single authorization snapshot. Changing account, task visibility
// or the freshly fetched graph replaces the whole cache, including pending reads.
export class MapPositionCache {
  private entries = new Map<string, Entry>();
  private pending = new Map<string, Promise<void>>();

  get(root: string, revision: number) {
    const entry = this.entries.get(root);
    return entry?.revision === revision ? entry.points : undefined;
  }

  async load(wanted: Revision[], read: ReadBatch) {
    const todo: Revision[] = [];
    const waits = new Set<Promise<void>>();
    const key = (row: Revision) => row.rootDutyId + "/" + row.revision;
    for (const row of wanted) {
      if (this.get(row.rootDutyId, row.revision)) continue;
      const underway = this.pending.get(key(row));
      if (underway) waits.add(underway);
      else todo.push(row);
    }
    for (let offset = 0; offset < todo.length; offset += batchSize) {
      const batch = todo.slice(offset, offset + batchSize);
      const versions = new Map(batch.map(row => [row.rootDutyId, row.revision]));
      const loading = read([...versions.keys()]).then(rows => {
        if (rows.length !== versions.size || rows.some(row => versions.get(row.rootDutyId) !== row.revision)) {
          throw new Error("업무 배치가 변경되었습니다. 지도를 다시 조회해 주세요.");
        }
        for (const row of rows) {
          const old = this.entries.get(row.rootDutyId);
          if (!old || old.revision <= row.revision) this.entries.set(row.rootDutyId, {
            revision: row.revision, points: new Map(row.positions.map(point => [point.nodeId, point])),
          });
        }
      }).finally(() => { for (const row of batch) this.pending.delete(key(row)); });
      for (const row of batch) this.pending.set(key(row), loading);
      waits.add(loading);
    }
    await Promise.all(waits);
  }

  accept(root: string, expected: number, patch: WorkflowWhiteboardPatch, saved: Revision & { replayed: boolean }) {
    // A retry can acknowledge an older request after another editor has worked.
    // A reset may cover only the points this actor owns. Reread in both cases.
    if (saved.replayed || patch.reset || saved.revision !== expected + 1) {
      this.entries.delete(root);
      return;
    }
    const points = expected === 0 ? new Map<string, WorkflowWhiteboardPosition>() : this.get(root, expected);
    if (!points) return;
    for (const {nodeId, x, y} of patch.positions ?? []) points.set(nodeId, {nodeId, x, y});
    this.entries.set(root, {revision: saved.revision, points});
  }
}
