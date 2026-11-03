import type { Feedback, Task, Status } from "./model";
export type Command =
  | {
      type: "task";
      id: string;
      revision: number;
      patch: Pick<Task, "title" | "phase" | "owner" | "status" | "blocked">;
    }
  | { type: "feedback"; item: Feedback }
  | { type: "status"; id: string; revision: number; status: Status }
  | {
      type: "review";
      id: string;
      feedback: Feedback;
      result: string;
      version: string;
    }
  | { type: "reply"; id: string; feedbackId: string; body: string }
  | { type: "decision"; id: string; revision: number; resolved: boolean };
