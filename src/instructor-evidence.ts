export function instructorGender(value: string): "남" | "여" | "" {
  const normalized = value.trim().toLowerCase();
  if (["male", "남", "남성", "남자"].includes(normalized)) return "남";
  if (["female", "여", "여성", "여자"].includes(normalized)) return "여";
  return "";
}

const clean = (value: string) => value.normalize("NFC").replace(/\d{6}\s*[-‐–]?\s*\d{7}/gu, "").trim();

export function residenceAddress(text: string): string {
  const rows = text.split(/\r?\n/).map(clean);
  const street = /[가-힣\d·. -]+(?:시|도|군|구)\s+.+(?:로|길|동|리|가)\s*\d/u;
  const candidates = rows.flatMap((row, index) => {
    const match = /^(?:현\s*재\s*)?주\s*소\s*[:：]?\s*(.*)$/u.exec(row);
    if (!match) return [];
    const value = match[1] || rows[index + 1] || "";
    return street.test(value) && value.length <= 500 && !/이전|변동\s*사유|주민\s*등록/u.test(value) ? [value] : [];
  });
  const distinct = [...new Set(candidates)];
  return distinct.length === 1 ? distinct[0] : "";
}

const evidenceFields = [
  ["자격명", /^(?:자\s*격\s*(?:증\s*)?명(?:칭)?|종\s*목)\s*[:：]?\s*(.*)$/u],
  ["발급기관", /^(?:발\s*급\s*기\s*관|발\s*행\s*기\s*관)\s*[:：]?\s*(.*)$/u],
  ["취득·발급일", /^(?:취\s*득\s*일|발\s*급\s*일)\s*[:：]?\s*(.*)$/u],
  ["근무기관", /^(?:근\s*무\s*기\s*관|근\s*무\s*처)\s*[:：]?\s*(.*)$/u],
  ["경력기간", /^(?:재\s*직\s*기\s*간|근\s*무\s*기\s*간|경\s*력\s*기\s*간)\s*[:：]?\s*(.*)$/u],
  ["담당업무", /^(?:담\s*당\s*업\s*무|직\s*무)\s*[:：]?\s*(.*)$/u],
] as const;

export function credentialSummary(text: string): string {
  const lines = text.split(/\r?\n/).map(clean);
  const fields = lines.flatMap(line => evidenceFields.flatMap(([label, pattern]) => {
    const value = pattern.exec(line)?.[1]?.trim();
    return value && value.length <= 160 && !/주민\s*등록|계좌\s*번호|생년\s*월일/u.test(value) ? [`${label}: ${value}`] : [];
  }));
  return [...new Set(fields)].join("\n");
}
