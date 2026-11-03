import type { Command } from "./commands";
import type { TaskDrafts } from "./task-drafts";
import type { OpinionDrafts } from "./opinion-drafts";
/** Call only after the write is confirmed, even if its subsequent read fails. */
export function clearConfirmedDraft(
  command: Command,
  tasks: TaskDrafts,
  opinions: OpinionDrafts,
) {
  if (command.type === "task") tasks.remove(command.id);
  if (command.type === "feedback")
    opinions.removeOpinion(command.item.version, command.item.target);
  if (command.type === "reply") opinions.removeReply(command.feedbackId);
}
