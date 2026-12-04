import { useMemo } from "react";
import type { WorkflowMapNode } from "./staff-workflow-map";
import type { MapBoardGroup } from "./staff-workflow-map-boards";

export function WorkMapBandIndex({ groups, selectedId, disabled, onJump }: {
  groups: readonly MapBoardGroup[]; selectedId?: string; disabled: boolean; onJump: (node: WorkflowMapNode) => void;
}) {
  const entries = useMemo(() => {
    const bands = groups.flatMap(({ group }) => group.nodes.filter(node => node.kind === "band" || node.kind === "expense"));
    bands.sort((a, b) => a.title.localeCompare(b.title, "ko") || (a.dueOn ?? "").localeCompare(b.dueOn ?? "") || a.id.localeCompare(b.id));
    const titles = new Map<string, number>();
    for (const node of bands) titles.set(node.title, (titles.get(node.title) ?? 0) + 1);
    const used = new Map<string, number>();
    return bands.map(node => {
      const details = titles.get(node.title)! > 1
        ? [node.section, node.dueOn ?? node.startOn, node.assigneeName].filter(Boolean).join(" · ") : "";
      const label = [node.title, details].filter(Boolean).join(" · ");
      const ordinal = (used.get(label) ?? 0) + 1;
      used.set(label, ordinal);
      return { node, label: ordinal > 1 ? label + " (" + ordinal + ")" : label };
    });
  }, [groups]);
  if (!entries.length) return null;
  return <nav className="work-map-band-index" aria-label="띠업무 바로가기">
    <strong>띠업무 바로가기</strong>
    <ul>{entries.map(({ node, label }) => <li key={node.id}>
      <button type="button" disabled={disabled} data-band-id={node.id}
        aria-label={label + " 위치로 이동"} aria-current={node.id === selectedId ? "location" : undefined} onClick={() => onJump(node)}>{label}</button>
    </li>)}</ul>
  </nav>;
}
