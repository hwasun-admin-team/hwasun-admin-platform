export const inventoryTabs = ["home", "receive", "stock", "items", "scan", "history", "quarterly", "orders"] as const;
export type InventoryTab = (typeof inventoryTabs)[number];
export const inventoryTabNames: Record<InventoryTab, string> = {
  home: "작업 홈", orders: "발주 관리", receive: "재고 등록", stock: "재고대장(현황)", items: "재고 인쇄(라벨링)",
  scan: "QR 배부", history: "최근 입출고", quarterly: "재고 검수",
};
export function requestedInventoryTab(search: string, view: "account" | "operations-inventory" = "operations-inventory") {
  const params = new URLSearchParams(search);
  return params.get("view") === view ? inventoryTabs.find(tab => tab === params.get("inventory")) : undefined;
}

export function inventoryAddress(href: string, view: "account" | "operations-inventory", tab: InventoryTab) {
  const url = new URL(href);
  url.searchParams.set("view", view);
  if (tab === "home" && view !== "account") url.searchParams.delete("inventory");
  else url.searchParams.set("inventory", tab);
  return url;
}

export function updateInventoryAddress(tab: InventoryTab) {
  if (new URLSearchParams(window.location.search).get("view") !== "operations-inventory") return;
  const url = inventoryAddress(window.location.href, "operations-inventory", tab);
  if (url.href !== window.location.href) history.replaceState(history.state, "", url);
}
