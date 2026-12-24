// Used by the page router and the calendar portal, including nested native dialogs.
export const calendarDrawerAccessRestored = "calendar-drawer-access-restored";
export const calendarDrawerClosed = "calendar-drawer-closed";
export const calendarDrawerLeaveRequest = "calendar-drawer-leave-request";

// Foreground readers resume from calendarDrawerAccessRestored. A temporary
// policy check is neither a permission denial nor an empty response.
export function calendarAccessHeld() {
  return !!document.getElementById("common-staff-duty-workspace")?.classList.contains("workflow-permission-check");
}

export function protectedCalendarDrawer() {
  const drawers = document.querySelectorAll<HTMLDialogElement>("dialog.shared-duty-calendar-drawer[open]");
  if (!Array.from(drawers).some(drawer => drawer.hasAttribute("data-duty-unsaved"))) return null;
  return drawers[drawers.length - 1];
}
