import { currentStatusToast, presentStatusToast, statusToastDuration } from "./status-toast";
import { temporaryStatusText } from "./status-toast-policy";

const selector = '[data-status-toast],[role="status"],p[aria-live="polite"],div[aria-live="polite"]';
const controls = 'a,button,input,select,textarea,summary,[contenteditable],[role="button"],[tabindex]';
const protectedArea = '[hidden],[inert],[contenteditable],[aria-hidden="true"],[aria-busy="true"],[role="alert"],[role="alertdialog"],[data-status-toast="inline"],dialog:not([open]),.stage-help-popups,.visually-hidden,.sr-only,[data-user-content]';
type Source = {
  doc: Document; message: string; startedAt: number;
  role: string | null; atomic: string | null;
  close?: () => void;
};
// React can move the same timeline panel between the main and PiP documents.
const managed = new WeakMap<HTMLElement, Source>();

function eligible(node: HTMLElement, text: string, previous?: Source) {
  const marker = node.getAttribute("data-status-toast");
  if (!temporaryStatusText(text, marker) || node.id === "notice" || !node.matches(selector)) return false;
  if (node.closest(protectedArea) || node.contains(node.ownerDocument.activeElement) || node.tabIndex >= 0 ||
      node.matches('button,input,select,textarea,a,[contenteditable],[aria-invalid="true"],[data-invalid="true"]') ||
      node.querySelector(controls) || node.querySelector('[role="alert"],[role="progressbar"]')) return false;
  if (/(?:^|[-\s])(warning|error|failed|danger)(?:[-\s]|$)/i.test(node.className)) return false;
  if (marker === null && (!node.matches('p[role="status"],div[role="status"],small[role="status"],span[role="status"]')
      || node.childElementCount || node.hasAttribute("tabindex"))) return false;
  if (node.parentElement?.closest(".portal-status-toast")) return false;
  if (!previous && (node.hasAttribute("popover") || node.classList.contains("portal-status-toast"))) return false;
  return true;
}

function restoreInline(node: HTMLElement, previous: Source) {
  managed.delete(node);
  previous.close?.();
  node.classList.remove("portal-status-toast");
  node.removeAttribute("data-status-expired");
  node.removeAttribute("popover");
  node.style.removeProperty("animation-duration");
  node.style.removeProperty("animation-delay");
  if (node.getAttribute("role") === "status" && previous.role === null) node.removeAttribute("role");
  if (previous.atomic === null) node.removeAttribute("aria-atomic");
  else node.setAttribute("aria-atomic", previous.atomic);
}

/** Promote the existing result element, preserving its DOM identity and text.
 * Forms that also show validation messages opt in only on successful results.
 * Check changed subtrees only: the calendar contains thousands of live nodes. */
export function observeStatusToasts(doc: Document) {
  let last: { message: string; startedAt: number } | undefined;
  let interacted = false;
  function newAction() { last = undefined; interacted = true; }
  function update(node: HTMLElement) {
    if (node.ownerDocument !== doc || !node.isConnected) return;
    const previous = managed.get(node);
    if (!previous && (node.classList.contains("portal-status-toast") || node.id === "notice" ||
        !interacted && !node.hasAttribute("data-status-toast"))) return;
    const message = node.textContent?.trim() ?? "";
    if (!eligible(node, message, previous)) {
      if (previous) restoreInline(node, previous);
      return;
    }
    const same = previous?.message === message;
    if (same && previous.doc === doc) return;
    previous?.close?.();
    // A workspace painting the same status again must not restart the timer.
    const startedAt = same ? previous.startedAt : last?.message === message ? last.startedAt : Date.now();
    const source: Source = {
      doc, message, startedAt,
      role: previous ? previous.role : node.getAttribute("role"),
      atomic: previous ? previous.atomic : node.getAttribute("aria-atomic"),
    };
    managed.set(node, source);
    last = { message, startedAt };
    if (Date.now() - startedAt >= statusToastDuration) {
      node.classList.add("portal-status-toast");
      node.setAttribute("data-status-expired", "");
    } else {
      source.close = presentStatusToast(node, message, startedAt, true);
    }
  }

  function collect(root: Element, nodes: Set<HTMLElement>) {
    if (root.matches(selector)) nodes.add(root as HTMLElement);
    if (root.firstElementChild) root.querySelectorAll<HTMLElement>(selector).forEach(node => nodes.add(node));
  }
  const observer = new MutationObserver(records => {
    const nodes = new Set<HTMLElement>();
    let opened = false;
    for (const record of records) {
      const element = record.target.nodeType === 1 ? record.target as Element : record.target.parentElement;
      if (!element) continue;
      if (record.type === "attributes") {
        if (record.attributeName === "open") {
          if (element.matches("dialog[open]")) { opened = true; collect(element, nodes); }
        } else if (record.attributeName === "hidden" || record.attributeName === "inert") {
          if (!element.closest("[hidden],[inert]")) collect(element, nodes);
        } else nodes.add(element as HTMLElement);
      } else {
        const parent = element.closest<HTMLElement>(selector);
        if (parent) nodes.add(parent);
        record.addedNodes.forEach(node => { if (node.nodeType === 1) collect(node as Element, nodes); });
      }
    }
    const active = currentStatusToast(doc);
    if (active?.node.closest("[hidden],[inert],dialog:not([open])")) active.close();
    else if (opened && active?.node.isConnected) active.raise();
    nodes.forEach(update);
  });

  function topLayer(event: Event) {
    const active = currentStatusToast(doc);
    const target = event.target as Element | null;
    if (!active || !target?.matches || target === active.node) return;
    if (target.hasAttribute("popover") && target.matches(":popover-open")) active.raise();
  }
  const actions = ["click", "input", "submit", "change", "drop", "keydown"];
  actions.forEach(type => doc.addEventListener(type, newAction, true));
  doc.addEventListener("toggle", topLayer, true);
  observer.observe(doc.body, {
    subtree: true, childList: true, characterData: true,
    attributes: true, attributeFilter: ["data-status-toast", "role", "hidden", "inert", "open"],
  });
  return () => {
    observer.disconnect();
    doc.removeEventListener("toggle", topLayer, true);
    actions.forEach(type => doc.removeEventListener(type, newAction, true));
    currentStatusToast(doc)?.close();
  };
}
