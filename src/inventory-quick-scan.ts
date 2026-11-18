// This shortcut carries only a screen selection. The inventory workspace checks
// the signed-in project's permissions before loading records or using a camera.
export const inventoryQuickScanHref = "?view=operations-inventory&inventory=scan";
export const inventoryScanLoginHref = "?view=account&inventory=scan";

export function inventoryQuickScanRequested(search = globalThis.location?.search ?? "") {
  const params = new URLSearchParams(search);
  return params.get("view") === "operations-inventory" && params.get("inventory") === "scan";
}

export function inventoryScanLoginRequested(search: string) {
  const params = new URLSearchParams(search);
  return params.get("view") === "account" && params.get("inventory") === "scan";
}

export function updateInventoryScanAddress(scanning: boolean) {
  const url = new URL(window.location.href);
  if (url.searchParams.get("view") !== "operations-inventory") return;
  if (scanning) url.searchParams.set("inventory", "scan");
  else url.searchParams.delete("inventory");
  if (url.href !== window.location.href) history.replaceState(history.state, "", url.href);
}
