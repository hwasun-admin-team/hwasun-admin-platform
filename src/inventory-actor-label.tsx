import type { InventorySnapshot } from "./smart-inventory-types";

export function actorLabel(snapshot: InventorySnapshot, id: string) {
  const actor = snapshot.actorLabels?.find(entry => entry.actorId === id);
  const label = [actor?.name, actor?.role].filter(Boolean).join(" · ");
  if (id === snapshot.actorId) return label ? label + " (내 계정)" : "내 계정";
  return label || "담당자 정보 없음";
}

export function InventoryActorLabel({ snapshot, actorId }: { snapshot: InventorySnapshot; actorId: string }) {
  return <details className="si-actor-label">
    <summary>{actorLabel(snapshot, actorId)}</summary>
    <small>계정 식별번호 {actorId}</small>
  </details>;
}
