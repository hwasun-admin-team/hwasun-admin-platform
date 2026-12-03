import type { StaffWorkflowFile } from "./staff-workflow-files-api";

export type WorkflowFlowLink = {
  id: string;
  caseId: string;
  stepKey: string;
  caseTitle: string;
  stepTitle: string;
  dutyId: string;
  childIndex: number | null;
  occurrenceOn: string | null;
  title: string;
  completedAt: string | null;
  assigneeName?: string;
  completedByName?: string;
  linkedAt: string;
  hasWorkflow: boolean;
  canShareFiles: boolean;
  sourceCaseId: string | null;
  sourceRevision?: number;
  revision?: number;
  wholeCase?: boolean;
  files: StaffWorkflowFile[];
};

export type WorkflowHandoff = {
  id: string;
  caseId: string;
  caseTitle: string;
  stepKey: string;
  stepTitle: string;
  senderId: string;
  senderName: string;
  recipientId: string;
  recipientName: string;
  note: string;
  state: "sent" | "accepted" | "returned";
  sentAt: string;
  respondedAt: string | null;
  responseNote: string;
  files: StaffWorkflowFile[];
  fileScope?: "stage" | "case";
  replacesId?: string | null;
};

export type WorkflowFlow = {
  links: WorkflowFlowLink[];
  handoffs: WorkflowHandoff[];
  recipients: { id: string; name: string; team: string | null }[];
};

export type WorkflowFlowCommand =
  | { op: "link"; caseId: string; stepKey: string; dutyId: string; childIndex: number | null; occurrenceOn: string | null; sourceRevision?: number; fileIds?: string[]; linkId?: string; expectedLinkRevision?: number; wholeCase?: boolean }
  | { op: "unlink"; caseId: string; linkId: string; expectedLinkRevision?: number }
  | { op: "send"; caseId: string; stepKey: string; recipientId: string; note: string; fileIds?: string[]; fileScope?: "stage" | "case"; replacesId?: string }
  | { op: "accept" | "return"; handoffId: string; note: string };
