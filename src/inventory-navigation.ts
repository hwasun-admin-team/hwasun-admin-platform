import { opsUUID } from "./operations-model";

export const inventoryTabs = ["home", "receive", "stock", "items", "scan", "history", "quarterly", "orders"] as const;
export type InventoryTab = (typeof inventoryTabs)[number];
export const inventoryTabNames: Record<InventoryTab, string> = {
  home: "작업 홈", orders: "발주 관리", receive: "물품 등록", stock: "물품 대장", items: "물품 라벨 인쇄",
  scan: "물품 배부", history: "최근 입출고", quarterly: "물품 검수",
};
export function requestedInventoryTab(search: string, view: "account" | "operations-inventory" = "operations-inventory") {
  const params = new URLSearchParams(search);
  if (params.get("view") !== view) return undefined;
  const requested = params.get("inventory");
  return requested === "dispatch" ? "scan" : inventoryTabs.find(tab => tab === requested);
}

export function inventoryAddress(href: string, view: "account" | "operations-inventory", tab: InventoryTab) {
  const url = new URL(href);
  url.searchParams.set("view", view);
  if (tab === "home" && view !== "account") url.searchParams.delete("inventory");
  // Only the dedicated QR bookmark keeps its camera request through sign-in.
  else if (tab === "scan" && url.searchParams.get("inventory") !== "scan") url.searchParams.set("inventory", "dispatch");
  else url.searchParams.set("inventory", tab);
  return url;
}

export function updateInventoryAddress(tab: InventoryTab) {
  if (new URLSearchParams(window.location.search).get("view") !== "operations-inventory") return;
  const url = inventoryAddress(window.location.href, "operations-inventory", tab);
  if (url.href !== window.location.href) history.replaceState(history.state, "", url);
}

export function purchaseInventoryRoute(search: string) {
  const params = new URLSearchParams(search);
  const caseId = params.get("workflowCase"), orderId = params.get("purchaseOrder");
  return {
    caseId: opsUUID(caseId) ? caseId : null,
    orderId: opsUUID(orderId) ? orderId : null,
  };
}
export function purchaseCalendarHref(caseId: string) {
  return "?view=common-staff-duties&dutyCase=" + encodeURIComponent(caseId);
}

export function inventoryOrders(caseId: string, orderId?: string) {
  const params = new URLSearchParams({ view: "operations-inventory", inventory: "orders", workflowCase: caseId });
  if (orderId) params.set("purchaseOrder", orderId);
  return "?" + params;
}
