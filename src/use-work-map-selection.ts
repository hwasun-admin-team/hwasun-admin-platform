import { useMemo, useState } from "react";
import type { SharedDuty } from "./shared-staff-duty-api";
import type { WorkflowMapNode, WorkflowMapSnapshot } from "./staff-workflow-map";
import type { WorkMapRegistrationItem } from "./staff-workflow-presets-api";

// Scope filters and the viewed month may change during a selection. Recheck
// stored labels against the current authorization snapshot when it refreshes.
export function useWorkMapSelection(byId: ReadonlyMap<string, WorkflowMapNode>, selected: WorkflowMapNode | undefined,
  multi: boolean, tasks: readonly SharedDuty[], snapshot: WorkflowMapSnapshot, initialId?: string) {
  const catalog = useMemo(() => {
    const roots = new Map(tasks.map(task => [task.id, task]));
    const allowed = new Set<string>();
    for (const task of tasks) {
      allowed.add("duty:" + task.id);
      task.structure?.checklist.forEach((_, i) => allowed.add("duty:" + task.id + "/child:" + i));
    }
    for (const entry of snapshot.cases) {
      const root = "duty:" + entry.id;
      allowed.add(root);
      for (const stage of entry.stages) {
        const id = root + "/stage:" + stage.key;
        allowed.add(id);
        for (const dot of stage.dots) allowed.add(id + "/dot:" + dot.key);
      }
    }
    for (const link of snapshot.links) {
      const id = "duty:" + link.dutyId + (link.childIndex == null ? "" : "/child:" + link.childIndex);
      allowed.add(id + (link.occurrenceOn && !link.wholeCase ? "/date:" + link.occurrenceOn : ""));
    }
    return {roots, allowed};
  }, [tasks, snapshot.cases, snapshot.links]);
  const [source, setSource] = useState(catalog);
  const [items, setItems] = useState<ReadonlyMap<string, WorkMapRegistrationItem>>(() => {
    const initial = initialId && byId.get(initialId);
    return initial ? new Map([[initial.id, initial]]) : new Map();
  });
  if (source !== catalog) {
    setSource(catalog);
    const valid = new Map(items);
    let changed = false;
    for (const [id, item] of items) {
      const base = id.split("/date:")[0];
      const revision = catalog.roots.get(item.dutyId)?.revision;
      if ((!catalog.allowed.has(id) && !catalog.allowed.has(base)) ||
          (item.presetDutyRevision != null && revision != null && item.presetDutyRevision !== revision)) {
        valid.delete(id);
        changed = true;
        continue;
      }
      const title = byId.get(id)?.title;
      if (title && title !== item.title) {
        valid.set(id, {...item, title});
        changed = true;
      }
    }
    if (changed) setItems(valid);
  }
  const checked = useMemo(() => new Set(items.keys()), [items]);
  const selectedNodes = useMemo(() => {
    if (!items.size && !multi) return selected ? [selected] : [];
    return Array.from(items.values());
  }, [items, selected, multi]);

  function pin(row: WorkMapRegistrationItem) {
    if (row.childIndex == null || row.presetDutyRevision !== undefined) return row;
    return {...row, presetDutyRevision:catalog.roots.get(row.dutyId)?.revision};
  }
  function apply(rows: readonly WorkMapRegistrationItem[], additive = false) {
    setItems(previous => {
      const next = additive ? new Map(previous) : new Map<string, WorkMapRegistrationItem>();
      for (const row of rows) next.set(row.id, pin(row));
      return next;
    });
  }
  function pick(ids: readonly string[], additive = false) {
    apply(ids.flatMap(id => byId.get(id) ?? []), additive);
  }
  function toggle(node: WorkflowMapNode) {
    setItems(previous => {
      const next = new Map(previous);
      if (!next.delete(node.id)) next.set(node.id, pin(node));
      return next;
    });
  }
  function remove(id: string) {
    setItems(previous => {
      const next = new Map(previous);
      next.delete(id);
      return next;
    });
  }
  return { checked, selectedNodes, apply, pick, toggle, remove };
}
