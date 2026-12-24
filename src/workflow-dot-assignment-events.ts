import { opsUUID } from "./operations-model";

export const dotAssignmentChanged = "workflow-dot-assignment-changed";
export const dotAssignmentOpened = "workflow-dot-assignment-open";
export const dotAssignmentHref = (id: string) => "?view=common-staff-duties&dotAssignment=" + encodeURIComponent(id);
export type DotEntry = { id: string; action?: "schedule" | "transfer" };

// Consume the entry once, before the mobile dialog gets its own history entry.
// A conflicting stage or duty link already has a drawer of its own.
export function takeDotAssignmentEntry(): DotEntry | null {
  const url = new URL(window.location.href);
  const ids = url.searchParams.getAll("dotAssignment");
  const actions = url.searchParams.getAll("dotAction");
  if ((!ids.length && !actions.length) || url.searchParams.get("view") !== "common-staff-duties") return null;
  url.searchParams.delete("dotAssignment");
  url.searchParams.delete("dotAction");
  window.history.replaceState(window.history.state, "", url);
  if (ids.length !== 1 || !opsUUID(ids[0]) || url.searchParams.get("stageHelp") || url.searchParams.get("dutyCase")) return null;
  const action = actions.length === 1 ? actions[0] : null;
  return { id: ids[0].toLowerCase(), action: action === "schedule" || action === "transfer" ? action : undefined };
}

export function openDotAssignment(id: string) {
  if (opsUUID(id)) window.dispatchEvent(new CustomEvent(dotAssignmentOpened, { detail: id }));
}
