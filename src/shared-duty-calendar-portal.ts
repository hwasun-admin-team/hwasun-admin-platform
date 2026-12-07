// Keep non-modal calendar menus alongside their trigger in the focused top layer.
export function calendarPortalHost(trigger: HTMLElement | null): HTMLElement {
  return trigger?.closest<HTMLElement>("[data-calendar-focus]") ?? document.body;
}
