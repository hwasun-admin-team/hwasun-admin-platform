import type { SupabaseClient } from "@supabase/supabase-js";
import { reminderChanged, sharedCalendarRead } from "./staff-calendar-reads";
import { array, bool, member, record, string, timestamp, uuid } from "./staff-workflow-response";
import { SharedDutyError, type SharedDutyScope } from "./shared-staff-duty-api";

export type StaffReminder = {
  source: "dot" | "stage"; id: string; direction: "sent" | "received";
  originalUnread?: boolean;
  canRemind: boolean; remindedAt: string | null; unread: boolean;
  title: string; stepTitle: string; target: string; person: string;
};
export type ReminderApi = ReturnType<typeof staffReminderApi>;
export { reminderChanged };

export function staffReminderApi(client: SupabaseClient, scope: SharedDutyScope, active: () => boolean) {
  function denied() {
    return new SharedDutyError("access", "요청이 처리됐거나 담당자가 바뀌었습니다. 목록을 다시 확인해 주세요.");
  }
  async function call(name: string, args: Record<string, unknown>) {
    if (!active()) throw denied();
    const invoke = () => client.rpc(name, { p_project_id: scope.projectId, p_expected_actor_id: scope.userId, ...args });
    const result = name === "portal_staff_request_reminders_v1"
      ? await sharedCalendarRead(client, scope, "reminders", active, invoke).catch(error => { if (!active()) throw denied(); throw error; })
      : await invoke();
    if (!active() || (result.error && ["42501", "28000", "PGRST301"].includes(result.error.code))) throw denied();
    if (result.error) throw new SharedDutyError("unavailable", "재요청 상태를 확인할 수 없습니다. 다시 시도해 주세요.");
    return result.data;
  }
  return {
    async list(): Promise<StaffReminder[]> {
      const data = await call("portal_staff_request_reminders_v1", {});
      return array(record(data).rows).map(value => {
        const row = record(value);
        return {
          id: uuid(row.id), source: member(row.source, { dot:true, stage:true }),
          direction: member(row.direction, { sent:true, received:true }),
          ...(row.originalUnread == null ? {} : {originalUnread: bool(row.originalUnread)}),
          canRemind: bool(row.canRemind), unread: bool(row.unread),
          remindedAt: row.remindedAt == null ? null : timestamp(row.remindedAt),
          title: string(row.title), stepTitle: string(row.stepTitle), target: string(row.target), person: string(row.person),
        };
      });
    },
    async remind(row: StaffReminder) {
      if (row.direction !== "sent" || !row.canRemind || row.remindedAt) throw denied();
      const sent = bool(await call("portal_staff_request_remind_v1", { p_source:row.source, p_id:uuid(row.id) }));
      window.dispatchEvent(new Event(reminderChanged));
      return sent;
    },
    async acknowledge(row: StaffReminder) {
      if (row.direction !== "received" || !row.unread || !row.remindedAt) throw denied();
      const saved = bool(await call("portal_staff_request_reminder_ack_v1", {
        p_source:row.source, p_id:uuid(row.id), p_alert_at:timestamp(row.remindedAt),
      }));
      window.dispatchEvent(new Event(reminderChanged));
      return saved;
    },
  };
}
