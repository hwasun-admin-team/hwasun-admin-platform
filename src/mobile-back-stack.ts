/** Only a visit token and a depth go into browser history. Drafts, files and
 * callbacks stay in the mounted workspace and are never replayed on reload. */
export type MobileStep = { back: () => void; forward?: () => void };
type Tab = MobileStep & { depth: number };
type Marker = { visit: string; depth: number };

const key = "portalMobile";
const marker = (): Marker | undefined => history.state?.[key];
const selected = '[aria-selected="true"],[aria-pressed="true"],[aria-current="page"]';
// Only navigation controls. Never replay arbitrary toggles, form actions or links.
// Workflow links and the shared duty calendar already push their own URLs.
const tabGroups = [
  'button[role="tab"]:not([id^="si-tab-"],[id^="step-tab-"],[id^="shared-duty-view-"])',
  ".lb-stages button", ".si-audit-mode button", "[data-ew-tab]", "[data-ip-tab]", "[data-ml-tab]",
  "[data-od-tab]", "[data-ap-tab]", "[data-pw-mode]", "#sd-directory,#sd-trash",
  "[data-ds-view]", "[data-ds-display]", "[data-mw-preview]", "#dc-view-month,#dc-view-week",
];
const toggles = '#admin-menu-toggle,.si-receipt-toggle,.si-row-warning,.si-quick-details-toggle,#si-stock-more';
const panels = 'dialog[open],.dp-dialog[role="dialog"],.ew-overlay [role="dialog"],.shared-calendar-overflow,[data-mobile-back],'
  + ':is(' + toggles + ')[aria-expanded="true"]';

function closePanel(panel: HTMLElement) {
  if (panel instanceof HTMLDialogElement) {
    // Use the same cancel event as Escape. Existing busy guards and unsaved
    // changes prompts must get a chance to keep the dialog open.
    if (typeof panel.requestClose === "function") panel.requestClose();
    else if (panel.dispatchEvent(new Event("cancel", { cancelable: true }))) panel.close();
  } else if (panel instanceof HTMLDetailsElement) panel.open = false;
  else if (panel.hasAttribute("data-mobile-back") || panel.matches(toggles)) panel.click();
  else panel.querySelector<HTMLElement>('#dp-dialog-close,#dp-dialog-cancel,#ew-close,[aria-label="목록 닫기"]')?.click();
}

class MobileBackStack {
  private screen?: MediaQueryList;
  private visit = "";
  private depth = 0;
  private tabs: Tab[] = [];
  private steps: MobileStep[] = [];
  private overlays: HTMLElement[] = [];
  private forward = new Map<number, () => void>();
  private settling = false;
  private trimming = false;
  private disclosureDestination?: { panel: HTMLElement; href: string };
  private syncAddress?: () => void;

  start() {
    if (this.screen) return;
    this.screen = matchMedia("(max-width: 900px), (pointer: coarse)");
    const observer = new MutationObserver(records => {
      if (this.overlays.length || this.visit && marker()?.visit !== this.visit ||
          records.some(record => record.type === "attributes" || Array.from(record.addedNodes)
            .some(node => node instanceof Element && (node.matches(panels) || node.querySelector(panels))))) this.sync();
    });
    const observe = () => {
      observer.disconnect();
      if (this.screen?.matches) observer.observe(document.body, {
        subtree: true, childList: true, attributes: true, attributeFilter: ["open", "data-mobile-back", "aria-expanded"],
      });
    };
    this.screen.addEventListener("change", observe);
    observe();
    document.addEventListener("click", event => {
      if (!this.screen?.matches || this.settling || !(event.target instanceof Element)) return;
      const detail = event.target.closest("summary")?.parentElement;
      if (detail instanceof HTMLDetailsElement && !detail.open) {
        // Track only disclosures opened by the user, never defaults on page load.
        this.overlays.push(detail);
        setTimeout(() => this.sync(), 0);
      }
      const button = event.target.closest("button");
      if (!button || button.matches(selected) || button.closest("dialog")) return;
      const group = tabGroups.find(selector => button.matches(selector));
      if (!group) return;
      const main = document.getElementById("main") ?? document.body;
      if (!main?.contains(button)) return;
      const list = () => Array.from(main.querySelectorAll<HTMLButtonElement>(group));
      const buttons = list();
      const before = buttons.findIndex(item => item.matches(selected) && item.parentElement === button.parentElement);
      const after = buttons.indexOf(button);
      if (before < 0 || after < 0) return;
      const resolve = (index: number, id: string) => () =>
        id ? main.querySelector<HTMLButtonElement>("#" + CSS.escape(id)) : list()[index];
      const from = resolve(before, buttons[before].id), to = resolve(after, button.id);
      // Some legacy workspaces replace their whole tab strip on each click.
      const record = () => {
        if (main.isConnected && to()?.matches(selected)) {
          this.tab(() => from()?.click(), () => to()?.click());
        }
      };
      window.addEventListener("click", click => { if (click === event) queueMicrotask(record); }, { once: true });
    }, true);
  }

  clear() {
    this.visit = "";
    this.depth = 0;
    this.tabs = [];
    this.steps = [];
    this.overlays = [];
    this.forward.clear();
    this.settling = this.trimming = false;
    this.disclosureDestination = undefined;
    this.syncAddress = undefined;
  }

  private write(depth: number) {
    const state = { ...history.state, [key]: { visit: this.visit, depth } };
    if (depth) history.pushState(state, "");
    else history.replaceState(state, "");
    this.depth = depth;
    this.forward.clear();
  }

  /** A shortcut that owns its URL can use the open menu's history entry.
   * Otherwise closing the menu would trim the route just pushed above it. */
  replaceMenuEntry(url: URL) {
    const current = marker();
    const menu = this.overlays.at(-1);
    if (!this.visit || this.trimming || this.settling || current?.visit !== this.visit ||
        !this.depth || current.depth !== this.depth || !menu?.matches('#admin-menu-toggle[aria-expanded="true"]')) return false;
    const depth = this.depth - 1;
    history.replaceState({ ...history.state, [key]: { visit: this.visit, depth } }, "", url);
    this.overlays.pop();
    this.depth = depth;
    this.forward.clear();
    return true;
  }

  tab(back: () => void, forward: () => void) {
    if (!this.screen?.matches || this.settling) return;
    if (this.visit && marker()?.visit !== this.visit) this.clear();
    this.begin();
    this.tabs.push({ depth: this.depth + 1, back, forward });
    this.steps = [];
    this.syncAddress = undefined;
    this.write(this.depth + 1);
  }

  /** A link can replace the current URL and unmount one or more open disclosures.
   * Keep its destination when removing those disclosures' temporary history entries. */
  retainDisclosureDestination(container: HTMLElement | null) {
    const panel = this.overlays.find(node => node instanceof HTMLDetailsElement && container?.contains(node));
    if (panel && this.visit && marker()?.visit === this.visit && !this.settling && !this.trimming) {
      this.disclosureDestination = { panel, href: location.href };
    }
  }

  workflow(steps: MobileStep[], syncAddress: () => void) {
    if (!this.screen?.matches && !this.visit) return;
    this.steps = steps;
    this.syncAddress = syncAddress;
    this.sync();
  }

  /** Called after showModal. Keep the dialog parameter on its own entry so
   * trimming a closed panel can't reopen it on the next page refresh. */
  setDialogAddress(parameter: string, value: string) {
    const url = new URL(location.href);
    if (this.screen?.matches && !this.trimming && !this.settling) {
      if (url.searchParams.has(parameter)) {
        url.searchParams.delete(parameter);
        history.replaceState(history.state, "", url);
      }
      this.sync();
    }
    const current = new URL(location.href);
    current.searchParams.set(parameter, value);
    if (current.href !== location.href) history.replaceState(history.state, "", current);
  }

  private begin() {
    if (!this.visit) {
      this.visit = crypto.randomUUID();
      this.write(0);
    }
  }

  private sync() {
    if (this.settling || this.trimming) return;
    if (this.visit && marker()?.visit !== this.visit) this.clear();
    if (!this.screen?.matches && !this.visit) return;
    const visible = Array.from(document.querySelectorAll<HTMLElement>(panels));
    this.overlays = this.overlays.filter(node => node instanceof HTMLDetailsElement
      ? node.isConnected && node.open : visible.includes(node));
    for (const panel of visible) if (!this.overlays.includes(panel)) this.overlays.push(panel);
    const target = (this.tabs.at(-1)?.depth ?? 0) + this.steps.length + this.overlays.length;
    if (!target && !this.visit) return;
    this.begin();
    // Explicit Close, a step link, or a successful submission already changed
    // the view. Consume those entries without asking the workspace to leave.
    if (target < this.depth) {
      if (this.disclosureDestination?.panel.isConnected || this.disclosureDestination?.href !== location.href)
        this.disclosureDestination = undefined;
      this.trimming = true;
      this.forward.clear();
      history.go(target - this.depth);
      return;
    }
    if (this.disclosureDestination && !this.disclosureDestination.panel.isConnected) this.disclosureDestination = undefined;
    while (this.depth < target) this.write(this.depth + 1);
    this.syncAddress?.();
  }

  /** Return false for ordinary workspace navigation, including the very first
   * entry, so the shell still handles permissions, drafts and leaving the app. */
  pop() {
    const destination = marker();
    if (!this.visit || destination?.visit !== this.visit || destination.depth === this.depth) {
      this.clear();
      return false;
    }
    const from = this.depth;
    this.depth = destination.depth;
    if (this.trimming) {
      this.trimming = false;
      const destinationHref = this.disclosureDestination?.href;
      this.disclosureDestination = undefined;
      if (destinationHref) history.replaceState(history.state, "", destinationHref);
      this.sync();
      return true;
    }
    this.settling = true;
    if (this.depth > from) {
      this.forward.get(this.depth)?.();
    } else {
      const overlay = this.overlays.at(-1);
      if (overlay) closePanel(overlay);
      else {
        const nested = this.steps.at(-1);
        const step = nested ?? this.tabs.pop();
        if (step?.forward) this.forward.set(from, () => {
          if (!nested) this.tabs.push(step as Tab);
          step.forward?.();
        });
        step?.back();
      }
    }
    // Give React's cancel handler time to commit. If it declined to close,
    // restore just that entry, without manufacturing a new root page.
    setTimeout(() => { this.settling = false; this.sync(); }, 0);
    return true;
  }
}

export const mobileBackStack = new MobileBackStack();
