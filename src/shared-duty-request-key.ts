import { normalizeDutyAssignment } from "./shared-duty-assignees";
import { opsUUID } from "./operations-model";
import type { SharedDutyCommand, SharedDutyScope } from "./shared-staff-duty-api";

type Reservation = { id: string; release: () => void };

/** Keep the request number across reloads without saving any of the entered fields. */
export async function reserveSharedDutyRequest(
  scope: SharedDutyScope, command: SharedDutyCommand,
): Promise<Reservation> {
  if (command.op === "create" && command.linkToStage) {
    return reserveScopedDutyRequest(scope, "hwasun.shared-duty-linked-create.v1.", normalizeDutyAssignment(command));
  }
  if (command.op === "reopen") {
    return reserveScopedDutyRequest(scope, "hwasun.shared-duty-reopen.v1.",
      [command.id, command.childIndex, command.expectedRevision, command.expectedCompletedAt]);
  }
  if (command.op === "setOccurrenceDone") {
    return reserveScopedDutyRequest(scope, "hwasun.shared-duty-day.v1.",
      [command.id, command.date, command.done, command.expectedRevision, ...(command.checkIndex === undefined ? [] : [command.checkIndex])]);
  }
  if (command.op === "create" && (command.metadata || command.calendar?.startTime || command.calendar?.endTime) ||
      command.op === "editDetails" && (command.metadata || command.calendar || command.schedule)) {
    return reserveScopedDutyRequest(scope, "hwasun.shared-duty-settings.v1.",
      command.op === "create" ? normalizeDutyAssignment(command) : command);
  }
  if (command.op === "delete" || command.op === "setDatePresence") {
    const target = [command.op, command.id, command.childIndex, command.expectedRevision];
    const fields = command.op === "setDatePresence" ? [...target, command.date, command.visible]
      : command.unlinkCollaboration ? [...target, command.unlinkCollaboration] : target;
    return reserveScopedDutyRequest(scope, "hwasun.shared-duty-request.v1.", fields);
  }
  const fields = command.op === "create"
    ? [command.op, command.title, command.assigneeId, command.dueOn, command.visibility]
    : command.op === "addSubtask" && command.childKind
      ? [command.op, command.id, command.expectedRevision, command.title, command.workType, command.childKind]
    : command.op === "setSchedule"
      ? [command.op, command.id, command.childIndex, command.expectedRevision,
        command.schedule.startOn, command.schedule.dueOn, command.schedule.recurring, command.schedule.repeat ?? null]
    : [command.op, command.id];
  const structure = command.op === "create" ? command.structure : undefined;
  const payload: unknown[] = structure ? [...fields, structure.section, structure.workType,
    structure.checklist.map(item => item.childKind ? [item.title, item.workType, item.childKind] : [item.title, item.workType])] : fields;
  if (command.op === "create" && command.calendar?.repeat) {
    payload.push(command.calendar.startOn, command.calendar.repeat);
    if (command.calendar.repeatRule) payload.push(command.calendar.repeatRule);
  }
  if (command.op === "setSchedule" && command.schedule.repeatRule) payload.push(command.schedule.repeatRule);
  const assignees = command.op === "create" ? normalizeDutyAssignment(command).coAssigneeIds : undefined;
  return reserveScopedDutyRequest(scope, "hwasun.shared-duty-request.v1.", assignees?.length ? [...payload, { coAssigneeIds: assignees }] : payload);
}

export async function reserveScopedDutyRequest(
  scope: SharedDutyScope, prefix: string, payload: unknown, fresh: string = crypto.randomUUID(),
): Promise<Reservation> {
  try {
    const bytes = new TextEncoder().encode(JSON.stringify([scope.projectId, scope.userId, payload]));
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    const fingerprint = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
    const key = prefix + fingerprint;
    const storage = window.sessionStorage;
    const pending = storage.getItem(key);
    const id = opsUUID(pending) ? pending : fresh;
    if (id !== pending) storage.setItem(key, id);
    return {
      id,
      release: () => {
        try {
          if (storage.getItem(key) === id) storage.removeItem(key);
        } catch { /* The confirmed request remains safe to replay. */ }
      },
    };
  } catch {
    return { id: fresh, release: () => {} };
  }
}
