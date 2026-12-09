// Used by the page router and the calendar portal, including nested native dialogs.
export const calendarDrawerAccessRestored = "calendar-drawer-access-restored";
export const calendarDrawerLeaveRequest = "calendar-drawer-leave-request";

export function protectedCalendarDrawer() {
  const drawers = document.querySelectorAll<HTMLDialogElement>("dialog.shared-duty-calendar-drawer[open]");
  if (!Array.from(drawers).some(drawer => drawer.hasAttribute("data-duty-unsaved"))) return null;
  return drawers[drawers.length - 1];
}
