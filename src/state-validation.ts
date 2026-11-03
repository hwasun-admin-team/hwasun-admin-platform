import { statuses, type State } from "./model";
type Row = Record<string, unknown>;
const row = (value: unknown): value is Row =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const strings = (value: Row, fields: string[]) =>
  fields.every((field) => typeof value[field] === "string");
const revision = (value: Row) =>
  value.revision === undefined ||
  (typeof value.revision === "number" &&
    Number.isSafeInteger(value.revision) &&
    value.revision > 0);
const rows = (value: unknown, validate: (value: Row) => boolean): boolean =>
  Array.isArray(value) &&
  value.every(
    (item) =>
      row(item) &&
      typeof item.id === "string" &&
      !!item.id.trim() &&
      validate(item),
  ) &&
  new Set(value.map((item) => item.id)).size === value.length;
/** Validate every rendered collection before accepting browser-local demo data. */
export function isPortalState(value: unknown): value is State {
  if (!row(value) || value.schemaVersion !== 1) return false;
  return (
    rows(
      value.tasks,
      (item) =>
        strings(item, ["title", "phase", "owner", "blocked"]) &&
        statuses.includes(item.status as never) &&
        revision(item),
    ) &&
    rows(
      value.feedback,
      (item) =>
        strings(item, [
          "page",
          "version",
          "target",
          "description",
          "kind",
          "author",
          "createdAt",
        ]) &&
        statuses.includes(item.status as never) &&
        revision(item) &&
        ["result", "verifiedVersion"].every(
          (key) => item[key] === undefined || typeof item[key] === "string",
        ),
    ) &&
    rows(
      value.decisions,
      (item) =>
        strings(item, ["title", "detail"]) &&
        typeof item.resolved === "boolean" &&
        revision(item),
    ) &&
    (value.phases === undefined ||
      (Array.isArray(value.phases) &&
        value.phases.every((item) => typeof item === "string"))) &&
    (value.replies === undefined ||
      rows(value.replies, (item) =>
        strings(item, ["feedbackId", "author", "body"]),
      )) &&
    (value.reviews === undefined ||
      rows(value.reviews, (item) =>
        strings(item, [
          "feedbackId",
          "reviewer",
          "version",
          "result",
          "createdAt",
        ]),
      ))
  );
}
