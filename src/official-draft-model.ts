import { seoulToday } from "./directory-presentation";
export type DraftTeam = "education" | "administration";
export type OfficialDraftData = {
  team: DraftTeam;
  year: number;
  kind: "internal" | "external";
  date: string;
  title: string;
  recipient: string;
  via: string;
  body: string;
  attachments: string;
  disclosure: "public" | "private";
  copiedFrom: string | null;
};
export type OfficialDraft = {
  id: string;
  revision: number;
  number: string | null;
  sequence: number | null;
  data: OfficialDraftData;
  createdBy: string;
  updatedAt: string;
};
export type DraftScope = { userId: string; projectId: string };
export const draftTeamNames = { education: "교육팀", administration: "행정팀" };
export function newOfficialDraft(
  team: DraftTeam = "education",
): OfficialDraftData {
  const date = seoulToday();
  return {
    team,
    year: Number(date.slice(0, 4)),
    kind: "internal",
    date,
    title: "",
    recipient: "내부결재",
    via: "",
    body: "",
    attachments: "",
    disclosure: "private",
    copiedFrom: null,
  };
}
const object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const uuid = (v: unknown): v is string =>
  typeof v === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const text = (v: unknown, max: number): v is string =>
  typeof v === "string" &&
  v.length <= max &&
  !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v);
export function parseOfficialDraftData(v: unknown): OfficialDraftData {
  const keys = Object.keys(newOfficialDraft());
  if (
    !object(v) ||
    Object.keys(v).length !== keys.length ||
    keys.some((k) => !Object.hasOwn(v, k)) ||
    !["education", "administration"].includes(String(v.team)) ||
    !Number.isInteger(v.year) ||
    Number(v.year) < 1900 ||
    Number(v.year) > 2200 ||
    !["internal", "external"].includes(String(v.kind)) ||
    !text(v.date, 10) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(v.date) ||
    !Number.isFinite(Date.parse(v.date + "T00:00:00Z")) ||
    new Date(v.date + "T00:00:00Z").toISOString().slice(0, 10) !== v.date ||
    Number(v.date.slice(0, 4)) !== v.year ||
    !text(v.title, 200) ||
    !text(v.recipient, 300) ||
    !text(v.via, 300) ||
    !text(v.body, 50000) ||
    !text(v.attachments, 10000) ||
    !["public", "private"].includes(String(v.disclosure)) ||
    !(v.copiedFrom === null || uuid(v.copiedFrom))
  )
    throw new Error("기안의 팀·연도·작성일·본문 형식을 확인해 주세요.");
  return structuredClone(v) as OfficialDraftData;
}
export function parseOfficialDraft(v: unknown): OfficialDraft {
  if (
    !object(v) ||
    Object.keys(v).length !== 7 ||
    !uuid(v.id) ||
    !Number.isInteger(v.revision) ||
    Number(v.revision) < 1 ||
    !uuid(v.createdBy) ||
    typeof v.updatedAt !== "string" ||
    !Number.isFinite(Date.parse(v.updatedAt))
  )
    throw new Error("기안 응답을 확인하지 못했습니다.");
  const data = parseOfficialDraftData(v.data);
  if (
    v.number === null
      ? v.sequence !== null
      : typeof v.number !== "string" ||
        !Number.isSafeInteger(v.sequence) ||
        Number(v.sequence) < 1 ||
        v.number !==
          `${draftTeamNames[data.team]}${data.year}-${String(v.sequence).padStart(3, "0")}`
  )
    throw new Error("문서번호 응답을 확인하지 못했습니다.");
  return { ...v, data } as OfficialDraft;
}
export function copyOfficialDraft(source: OfficialDraft): OfficialDraftData {
  const next = newOfficialDraft(source.data.team);
  return {
    ...structuredClone(source.data),
    date: next.date,
    year: next.year,
    copiedFrom: source.id,
  };
}
export function officialBodyText(data: OfficialDraftData): string {
  const body = data.body.trim(),
    attachment = data.attachments.trim();
  return `${body}${attachment ? `\n\n붙임  ${attachment.replace(/^붙임\s*/, "")}` : ""}${/(?:^|\s)끝\.$/.test(attachment || body) ? "" : `${attachment || body ? "  " : ""}끝.`}`;
}
export function officialDocumentText(
  data: OfficialDraftData,
  number: string | null = null,
): string {
  return [
    `“미래를 함께 그려요”`,
    "화순장애인평생교육원",
    `수신자  ${data.kind === "internal" ? "내부결재" : data.recipient}`,
    data.via ? `(경유)  ${data.via}` : "",
    `제목  ${data.title}`,
    "",
    officialBodyText(data),
    "",
    "화순장애인평생교육원장",
    `시행  ${number || "문서번호 미발급"} (${data.date})`,
    data.disclosure === "private" ? "비공개" : "공개",
  ]
    .filter((s, i, a) => s || (i && a[i - 1]))
    .join("\n");
}
export const draftEscape = (value: unknown) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
export function officialClipboardHTML(
  data: OfficialDraftData,
  whole = false,
  number: string | null = null,
): string {
  const text = whole
    ? officialDocumentText(data, number)
    : officialBodyText(data);
  return `<div style="font-family:'함초롬바탕','HCR Batang',Batang,serif;font-size:13pt;line-height:1.8">${text
    .split("\n")
    .map((line) => `<p style="margin:0">${draftEscape(line) || "<br>"}</p>`)
    .join("")}</div>`;
}
export function exportOfficialDraft(data: OfficialDraftData): string {
  return JSON.stringify({ format: "hwasun-official-draft-1", data }, null, 2);
}
export function importOfficialDraft(text: string): OfficialDraftData {
  const value: unknown = JSON.parse(text);
  if (
    !object(value) ||
    Object.keys(value).length !== 2 ||
    value.format !== "hwasun-official-draft-1"
  )
    throw new Error("이 앱에서 내보낸 기안 파일을 선택해 주세요.");
  const data = parseOfficialDraftData(value.data),
    today = newOfficialDraft(data.team);
  return { ...data, date: today.date, year: today.year, copiedFrom: null };
}

/** Project only the letter text; old approval/dispatch fields never become attachments. */
export function importOfficialSourceText(
  text: string,
  filename: string,
): OfficialDraftData {
  const data = newOfficialDraft(
    filename.startsWith("[행정팀") ? "administration" : "education",
  );
  data.title = filename
    .replace(/^\[[^\]]+\]\s*/, "")
    .replace(/\.[^.]+$/, "")
    .slice(0, 200);
  const lines = text.split(/\r?\n/),
    titleIndex = lines.findIndex((l) => /^\s*제\s*목(?:\s|$)/.test(l));
  const recipientIndex = lines.findIndex((l) =>
    /^\s*수\s*신(?:자)?(?:\s|$)/.test(l),
  );
  if (recipientIndex >= 0) {
    const value =
      lines[recipientIndex].replace(/^\s*수\s*신(?:자)?\s*/, "").trim() ||
      lines[recipientIndex + 1]?.trim();
    if (value && !/^(?:\(?경유\)?|제\s*목)/.test(value)) {
      data.kind = value.includes("내부결재") ? "internal" : "external";
      data.recipient =
        data.kind === "internal" ? "내부결재" : value.slice(0, 300);
    }
  }
  let bodyLines = titleIndex >= 0 ? lines.slice(titleIndex + 1) : lines;
  const footer = bodyLines.findIndex((l) =>
    /^\s*(?:화순장애인평생교육원장|교육팀장|행정팀장|교육원장|협조자|시\s*행|접\s*수|전화번호|팩스번호)(?:\s|$)/.test(
      l,
    ),
  );
  if (footer >= 0) bodyLines = bodyLines.slice(0, footer);
  let letter = bodyLines.join("\n");
  const ending = /끝\s*\./.exec(letter);
  if (ending) letter = letter.slice(0, ending.index + ending[0].length);
  bodyLines = letter.split("\n");
  const attach = bodyLines.findIndex((l) => /^\s*붙\s*임(?:\s|$)/.test(l));
  if (attach >= 0) {
    data.attachments = bodyLines
      .slice(attach)
      .join("\n")
      .replace(/^\s*붙\s*임\s*/, "")
      .trim()
      .slice(0, 10000);
    bodyLines = bodyLines.slice(0, attach);
  }
  data.body = bodyLines.join("\n").trim().slice(0, 50000);
  return data;
}
