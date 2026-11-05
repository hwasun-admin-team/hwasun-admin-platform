import type { Task } from "./model";
export type TaskFilters = {
  query: string;
  owner: string;
  phase: string;
  status: string;
  blockedOnly: boolean;
  unfinishedOnly: boolean;
  layout: "board" | "list";
};
export const emptyTaskFilters = (): TaskFilters => ({
  query: "",
  owner: "",
  phase: "",
  status: "",
  blockedOnly: false,
  unfinishedOnly: false,
  layout: "board",
});
export function filterTasks(tasks: Task[], filters: TaskFilters): Task[] {
  const terms = filters.query
    .trim()
    .normalize("NFKC")
    .toLocaleLowerCase("ko")
    .split(/\s+/)
    .filter(Boolean);
  return tasks.filter((t) => {
    if (
      (filters.owner && t.owner !== filters.owner) ||
      (filters.phase && t.phase !== filters.phase) ||
      (filters.status && t.status !== filters.status) ||
      (filters.blockedOnly && !t.blocked.trim()) ||
      (filters.unfinishedOnly && t.status === "완료")
    )
      return false;
    if (!terms.length) return true;
    const searchable = [t.id, t.title, t.phase, t.owner, t.blocked]
      .join(" ")
      .normalize("NFKC")
      .toLocaleLowerCase("ko");
    return terms.every((term) => searchable.includes(term));
  });
}
