export type DutyShareCommand = {
  dutyId: string;
  expectedRevision: number;
  recipientId: string;
  note: string;
} & (
  | { scope: "whole" }
  | { scope: "stages"; workflowRevision: number; stageKeys: string[]; assignUnowned: boolean; occurrenceOn: string | null }
  | { scope: "dot"; workflowRevision: number; stepKey: string; dotKey: string; planRevision: number; occurrenceOn: string | null }
);
