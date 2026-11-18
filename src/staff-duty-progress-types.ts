/** Local planning labels and history; these never grant account permissions. */
export type DutyWorkType = "primary" | "secondary" | null;
export type DutySchedule =
  | { kind: "none"; dueDate: string | null }
  | { kind: "daily"; startDate: string; endDate: string | null; weekdaysOnly: boolean }
  | { kind: "weekly"; startDate: string; endDate: string | null; weekdays: number[] }
  | { kind: "monthly"; startDate: string; endDate: string | null; days: number[] }
  | { kind: "dates"; dates: string[] };

/** Append-only completion/reopening labels as they were when recorded. */
export type DutyProgressEvent = {
  id: string;
  taskId: string;
  roleId: string;
  scheduleVersion: number;
  periodKey: string;
  dueDate: string | null;
  referenceDate: string;
  done: boolean;
  at: string;
  byRoleId: string;
  taskTitle: string;
  roleTitle: string;
  checklistItemId?: string | null;
  checklistItemTitle?: string;
  handoffId?: string;
};
