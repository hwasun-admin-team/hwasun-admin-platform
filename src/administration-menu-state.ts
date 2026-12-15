/** Geometry and focus only. Never copy an old menu's markup or permitted destinations. */
export function setMenuOpen(root: HTMLElement, open: boolean) {
  const toggle = root.querySelector<HTMLButtonElement>("#admin-menu-toggle");
  const sidebar = root.querySelector<HTMLElement>("#admin-sidebar");
  toggle?.setAttribute("aria-expanded", String(open));
  toggle?.setAttribute("aria-label", open ? "전체 메뉴 닫기" : "전체 메뉴 열기");
  root.classList.toggle("admin-menu-open", open);
  if (open && sidebar) {
    const top = toggle?.closest("header")?.getBoundingClientRect().bottom ?? 0;
    sidebar.style.setProperty("--admin-menu-top", Math.max(0, top) + "px");
    // In the pinned drawer, show the open section together with its parent when space permits.
    const parent = sidebar.querySelector<HTMLElement>(".admin-nav-item.is-active");
    if (parent && sidebar.scrollHeight > sidebar.clientHeight) {
      const details = parent.nextElementSibling;
      const group = details?.matches(".admin-nav-submenu, #admin-duty-submenu") ? details : parent;
      const bounds = sidebar.getBoundingClientRect();
      const start = parent.getBoundingClientRect().top;
      const end = group.getBoundingClientRect().bottom;
      if (start < bounds.top) sidebar.scrollTop += start - bounds.top - 6;
      else if (end > bounds.bottom)
        sidebar.scrollTop += Math.min(start - bounds.top - 6, end - bounds.bottom + 8);
    }
  }
}

export function focusMenuPage(target: HTMLElement, entry: number) {
  target.dataset.menuEntry = String(entry);
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: "start", behavior: "instant" });
}

/** Called only across a refresh of the same verified account, policy and page. */
export function preserveMenuPosition(root: HTMLElement, entry: number) {
  const focus = document.activeElement;
  const menu = root.querySelector<HTMLElement>("#admin-sidebar");
  if (menu && root.classList.contains("admin-menu-open")) {
    const scroll = menu.scrollTop;
    const toggleFocused = focus?.id === "admin-menu-toggle";
    const button = focus instanceof HTMLButtonElement && menu.contains(focus) ? focus : null;
    const destination = button?.dataset.go;
    const group = button?.classList.contains("admin-nav-item");
    return () => {
      const current = root.querySelector<HTMLElement>("#admin-sidebar");
      if (!current || document.activeElement !== document.body) return;
      setMenuOpen(root, true);
      current.scrollTop = scroll;
      if (toggleFocused) root.querySelector<HTMLButtonElement>("#admin-menu-toggle")?.focus({ preventScroll: true });
      if (destination) {
        const controls = current.querySelectorAll<HTMLButtonElement>("button[data-go]:not(:disabled)");
        Array.from(controls).find(control => control.dataset.go === destination &&
          control.classList.contains("admin-nav-item") === group)?.focus({ preventScroll: true });
      }
    };
  }
  if (!(focus instanceof HTMLElement) || focus.dataset.menuEntry !== String(entry)) return;
  const selector = focus.id === "main" ? "#main"
    : focus.matches("#task-results[data-handoff-results]") ? "#task-results[data-handoff-results]" : null;
  if (!selector) return;
  const before = focus.getBoundingClientRect().top;
  return () => {
    const target = root.querySelector<HTMLElement>(selector);
    if (!target || document.activeElement !== document.body) return;
    target.dataset.menuEntry = String(entry);
    target.focus({ preventScroll: true });
    const pinned = root.querySelector(".admin-topbar:has(.admin-topbar-pin[aria-pressed=true])");
    const top = pinned?.getBoundingClientRect().bottom ?? 0;
    if (before >= top - 1 && target.getBoundingClientRect().top < top - 1)
      target.scrollIntoView({ block: "start", behavior: "instant" });
  };
}
