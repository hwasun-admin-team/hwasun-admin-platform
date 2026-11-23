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

// An inventory destination is a UI hint, never an authorization grant.
export const inventoryLauncherHref = "/?view=inventory-app";
const inventoryLaunchTargets = ["scan", "stock", "items", "receive", "launcher"] as const;
type InventoryLaunchTarget = (typeof inventoryLaunchTargets)[number];
export function inventoryLauncherRequested(search: string) {
  return new URLSearchParams(search).get("view") === "inventory-app";
}
export function inventoryLoginTarget(search: string): InventoryLaunchTarget | null {
  const params = new URLSearchParams(search);
  const target = params.get("inventory");
  return params.get("view") === "account" && (inventoryLaunchTargets as readonly string[]).includes(target ?? "")
    ? target as InventoryLaunchTarget : null;
}
export function inventoryWorkspaceEntry(search = globalThis.location?.search ?? "") {
  const params = new URLSearchParams(search);
  const target = params.get("inventory");
  return params.get("view") === "operations-inventory" &&
    (target === "scan" || target === "stock" || target === "items" || target === "receive") ? target : null;
}
export function inventoryAppSource(search: string) {
  return new URLSearchParams(search).get("inventoryApp") === "1" &&
    !!(inventoryLoginTarget(search) || inventoryWorkspaceEntry(search));
}
export function inventoryAppActionHref(target: Exclude<InventoryLaunchTarget, "launcher">) {
  return inventoryHrefFor(target) + "&inventoryApp=1";
}
export function inventoryLoginHrefFor(target: InventoryLaunchTarget, fromApp = false) {
  return "/?view=account&inventory=" + target + (fromApp ? "&inventoryApp=1" : "");
}
export function inventoryHrefFor(target: InventoryLaunchTarget) {
  return target === "launcher" ? inventoryLauncherHref : "/?view=operations-inventory&inventory=" + target;
}
