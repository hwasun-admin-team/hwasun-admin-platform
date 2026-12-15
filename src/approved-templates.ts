import { opsDate, opsUUID } from "./operations-model";
import type {
  FoundationItem, FoundationMetadata, FoundationSnapshot, FoundationVersion,
} from "./foundation-cloud-repository";

export type ApprovedTemplate = {
  id: string; versionId: string; revision: number;
  title: string; bundle: FoundationMetadata["bundleId"]; extension: string;
  revisionDate: string; from: string; to: string; year?: number; semester?: number;
  visibility: FoundationMetadata["visibility"]; programId: string;
};

function visibleRole(role: FoundationSnapshot["role"], metadata: FoundationMetadata) {
  return role === "operator" || role === "teacher" && metadata.visibility === "teaching" &&
    ["programs", "learners", "attendance"].includes(metadata.bundleId) && !!metadata.programId;
}

/** Project only the current, approved, blank version. Neither a teaching share
 * nor a matching filename establishes an approval or a connection to another form. */
function approved(item: FoundationItem, today: string): ApprovedTemplate | null {
  const { metadata: meta } = item;
  if (meta.documentKind !== "blankForm" || item.reviewState !== "approved" ||
      !opsUUID(item.submittedBy) || !opsUUID(item.approvedBy) || item.approvedRevision !== item.revision ||
      !opsUUID(item.id) || !opsUUID(item.currentVersionId) || !Number.isSafeInteger(item.revision) || item.revision < 1 ||
      !opsDate(today) || meta.revisionDate && (!opsDate(meta.revisionDate) || meta.revisionDate > today) ||
      meta.appliesFrom && (!opsDate(meta.appliesFrom) || meta.appliesFrom > today) ||
      meta.appliesTo && (!opsDate(meta.appliesTo) || meta.appliesTo < today)) return null;
  return {
    id: item.id, versionId: item.currentVersionId, revision: item.revision,
    title: meta.title, bundle: meta.bundleId, extension: item.filename.split(".").at(-1)!.toLowerCase(),
    revisionDate: meta.revisionDate || "", from: meta.appliesFrom || "", to: meta.appliesTo || "",
    year: meta.academicYear, semester: meta.semester,
    visibility: meta.visibility, programId: meta.programId || "",
  };
}

export function approvedTemplates(snapshot: FoundationSnapshot, project: string, today: string): ApprovedTemplate[] {
  const seen = new Set<string>();
  const forms: ApprovedTemplate[] = [];
  for (const item of snapshot.items) {
    if (item.projectId !== project || seen.has(item.id) || !visibleRole(snapshot.role, item.metadata)) {
      throw Error("자료실의 열람 범위를 다시 확인하세요.");
    }
    seen.add(item.id);
    const form = approved(item, today);
    if (form) forms.push(form);
  }
  return forms.sort((a, b) => a.title.localeCompare(b.title, "ko") ||
    b.revisionDate.localeCompare(a.revisionDate) || a.id.localeCompare(b.id));
}

/** Validate the metadata before fetching any bytes and again before saving the copy. */
export function matchesApprovedTemplate(selected: ApprovedTemplate, item: FoundationItem,
  version: FoundationVersion, role: FoundationSnapshot["role"], project: string, today: string): boolean {
  if (item.projectId !== project || !visibleRole(role, item.metadata) || !visibleRole(role, version.metadata) ||
      item.currentVersionId !== version.id || item.id !== version.itemId || item.revision !== version.version ||
      item.filename !== version.filename || item.mime !== version.mime || item.size !== version.size) return false;
  const record = approved(item, today);
  const original = approved({ ...item, metadata: version.metadata }, today);
  if (!record || !original) return false;
  return (Object.keys(record) as (keyof ApprovedTemplate)[]).every(key =>
    record[key] === selected[key] && original[key] === selected[key]);
}

export function copyName(form: ApprovedTemplate): string {
  const title = Array.from(form.title.replace(/[\\/:*?"<>|\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, " ")
    .replace(/\s+/g, " ").replace(/^\.+/, "").trim()).slice(0, 48).join("");
  return `${title || "양식"}_${form.id.slice(-8)}_${form.revision}판_작성용.${form.extension}`;
}

export function templatePeriod(form: ApprovedTemplate) {
  const period = form.from && form.to ? `${form.from} ~ ${form.to}`
    : form.from ? `${form.from}부터` : form.to ? `${form.to}까지` : "적용 기간 미기재";
  return [form.year && `${form.year}학년도`, form.semester && `${form.semester}학기`, period].filter(Boolean).join(" · ");
}
