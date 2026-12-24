// The timeline accepts a bounded evidenceHint string. Keep the requirement on
// the dot and derive fulfillment from the current case's committed uploads.
const marker = "[자료 등록 필요]";
const perDayMarker = "[날짜별]";
const ownerMarker = "[요청자]";
export type MaterialOptions = { perDay: boolean; byOwner: boolean };

export function needsNewMaterial(value?: string | null): boolean {
  return !!value?.trimStart().startsWith(marker);
}

// Options are adjacent to the marker. Anything after a space is the
// user's description, even if it starts with a bracketed word.
export function materialPerDay(value?: string | null): boolean {
  return !!value?.trimStart().startsWith(marker + perDayMarker);
}

export function materialByOwner(value?: string | null): boolean {
  return !!value?.trimStart().startsWith(marker + (materialPerDay(value) ? perDayMarker : "") + ownerMarker);
}

function prefix(perDay: boolean, byOwner: boolean) {
  return marker + (perDay ? perDayMarker : "") + (byOwner ? ownerMarker : "");
}

export function materialHint(value?: string | null): string {
  const text = value?.trim() ?? "";
  return needsNewMaterial(text) ? text.slice(prefix(materialPerDay(text), materialByOwner(text)).length).trim() : text;
}

export function encodeMaterialHint(value: string, required: boolean,
  perDay = materialPerDay(value), byOwner = materialByOwner(value)): string {
  const hint = materialHint(value);
  return required ? [prefix(perDay, byOwner), hint].filter(Boolean).join(" ") : hint;
}

// Callers scope the files to this case and stage. Linked prior files still
// satisfy ordinary hints, but cannot close a new-upload reminder.
export function hasDotMaterial(dot: { key: string; evidenceHint?: string },
  files: readonly { kind: string; dotKey?: string | null; originalFileId?: string }[]) {
  const directOnly = needsNewMaterial(dot.evidenceHint);
  return files.some(file => file.kind === "material" && file.dotKey === dot.key && (!directOnly || !file.originalFileId));
}
