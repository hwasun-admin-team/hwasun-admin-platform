import type { WorkflowPlan, WorkflowStep } from "../workflow-entry";

/** Proposed blank paperwork only. No account-, role- or project-specific values. */
export interface Worksheet {
  when: string;
  source: string;
  reference: string;
  columns: readonly [string, string, string, string, string];
  checks: readonly [string, string, string];
  next: string;
}

export interface Guide {
  plan: WorkflowPlan;
  sheet: Worksheet;
  related: readonly (readonly [screenId: string, action: string])[];
}

export function step(source: string, input: string, verify: string, handoff: string): WorkflowStep {
  return { source, input, verify, handoff };
}
