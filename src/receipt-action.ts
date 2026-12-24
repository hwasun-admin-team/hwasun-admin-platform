import { currentWorkAssignee, matchesReceipt, type Receipt } from "./work-receipts";
import "./receipt-action.css";

// An open receipt matters only for its own recipient and occurrence.
export function workingReceipt(receipts: readonly Receipt[], kind: Receipt["kind"], id: string, date: string | null, recipient?: string) {
  const actor = currentWorkAssignee();
  if (!actor || (recipient && recipient !== actor)) return undefined;
  return receipts.find(row => row.canRespond && !row.done && (row.decision === "working" || row.decision === "start")
    && matchesReceipt(row,kind,id,date,actor));
}
