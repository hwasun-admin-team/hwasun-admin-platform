import { opsUUID } from "./operations-model";

export const dotAssignmentChanged = "workflow-dot-assignment-changed";
export const dotAssignmentOpened = "workflow-dot-assignment-open";

export function openDotAssignment(id: string) {
  if (opsUUID(id)) window.dispatchEvent(new CustomEvent(dotAssignmentOpened, { detail: id }));
}
