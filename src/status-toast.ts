import "./status-toast.css";

export const statusToastDuration = 4_000;

// A shell repaint replaces #notice, while some workspaces keep their DOM.
// The pinned Today panel belongs to another document, with its own top layer.
type Active = { node: HTMLElement; close: () => void; raise: () => void };
const layers = new Map<Document, Active>();
let shell: { message: string; startedAt: number } | undefined;

export function presentStatusToast(node: HTMLElement, message: string, startedAt = Date.now(), keepContents = false) {
  const doc = node.ownerDocument;
  const view = doc.defaultView;
  const elapsed = Math.max(0, Date.now() - startedAt);
  if (!view || !message || elapsed >= statusToastDuration) return;
  layers.get(doc)?.close();

  const transient = !node.isConnected;
  node.classList.add("portal-status-toast");
  node.setAttribute("role", "status");
  node.setAttribute("aria-atomic", "true");
  node.setAttribute("popover", "manual");
  node.style.animationDuration = statusToastDuration + "ms";
  node.removeAttribute("data-status-expired");
  if (transient) doc.body.append(node);
  if (!keepContents) node.textContent = message;

  const close = () => {
    if (layers.get(doc)?.close !== close) return;
    view.clearTimeout(timer);
    layers.delete(doc);
    if (transient) node.remove();
    else {
      if (node.isConnected && node.ownerDocument === doc && node.hasAttribute("popover")) node.hidePopover?.();
      if (keepContents) node.setAttribute("data-status-expired", "");
      else node.textContent = "";
    }
  };
  // Dialogs and other popovers can open after a result. Re-enter the top layer
  // without resetting the original deadline or touching any focused control.
  const raise = () => {
    if (!node.isConnected || node.ownerDocument !== doc || !node.hasAttribute("popover")) { close(); return; }
    node.style.animationDelay = -Math.max(0, Date.now() - startedAt) + "ms";
    if (typeof node.showPopover === "function") {
      if (node.matches(":popover-open")) node.hidePopover();
      node.showPopover();
    }
  };
  const timer = view.setTimeout(close, statusToastDuration - elapsed);
  layers.set(doc, { node, close, raise });
  raise();
  return close;
}

export function currentStatusToast(doc: Document) {
  return layers.get(doc);
}

/** Use for transient results only. Keep recovery actions and field errors in their forms. */
export function showStatusToast(message: string) {
  return presentStatusToast(document.createElement("div"), message);
}

export function syncShellNotice(message: string, rendering = false) {
  const node = document.querySelector<HTMLElement>("div#notice");
  if (!node) return;
  const active = layers.get(document);
  if (!message) {
    shell = undefined;
    if (active?.node.id === "notice") active.close();
    return;
  }
  if (rendering && shell?.message === message) {
    if (active?.node.id !== "notice" || active.node === node) return;
  } else shell = { message, startedAt: Date.now() };
  presentStatusToast(node, message, shell.startedAt);
}

export function clearStatusToast() {
  for (const layer of layers.values()) layer.close();
  shell = undefined;
}
