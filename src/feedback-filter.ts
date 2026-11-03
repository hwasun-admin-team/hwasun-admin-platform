import type { Feedback } from "./model";
export type FeedbackFilters = {
  query: string;
  status: string;
  kind: string;
  version: string;
  unfinishedOnly: boolean;
};
export const emptyFeedbackFilters = (): FeedbackFilters => ({
  query: "",
  status: "",
  kind: "",
  version: "",
  unfinishedOnly: false,
});
export function filterFeedback(
  items: Feedback[],
  filters: FeedbackFilters,
): Feedback[] {
  const normalized = (value: string) =>
    value.normalize("NFKC").toLocaleLowerCase("ko");
  const terms = normalized(filters.query).trim().split(/\s+/).filter(Boolean);
  return items.filter(
    (item) =>
      (!filters.status || item.status === filters.status) &&
      (!filters.kind || item.kind === filters.kind) &&
      (!filters.version || item.version === filters.version) &&
      (!filters.unfinishedOnly || item.status !== "완료") &&
      terms.every((term) =>
        normalized(
          [
            item.id,
            item.description,
            item.author,
            item.target,
            item.version,
            item.kind,
          ].join(" "),
        ).includes(term),
      ),
  );
}
