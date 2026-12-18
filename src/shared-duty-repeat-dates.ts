import { opsDate } from "./operations-model";
import { structureLimits } from "./shared-staff-duty-api";

export type CopyText = { title: string; memo: string };
type Field = keyof CopyText;
type Slot = { field: Field; offset: number; literal: string; id: string; basis: "start" | "due" };
export type RepeatDatePlan = {
  original: CopyText;
  slots: Slot[];
  selected: string[];
  appliedOn?: string;
  startOn?: string;
  preference?: { key: string; revision: number; remembered: boolean; modified?: boolean };
};

// Consider only whole dates that agree with the source. A different year, a contract number,
// a URL or an arbitrary numeral in the memo is not a date variable.
function dateSlots(field: Field, value: string, anchor: string, first?: string) {
  const end = anchor.split("-").map(Number);
  const start = first?.split("-").map(Number);
  const slots: Slot[] = [];
  const pattern = /(?<![\p{L}\p{N}/_.@=-])(?:(\d{4})\s*([-./])\s*(\d{1,2})\s*\2\s*(\d{1,2})|(?:(\d{4})년\s*)?(\d{1,2})월(?:\s*(\d{1,2})일)?)(?![\d/@_=-])/gu;
  for (const match of value.matchAll(pattern)) {
    const [literal, isoY, , isoM, isoD, y, m, d] = match;
    const offset = match.index;
    const prefix = value.slice(0,offset).split(/\s/u).at(-1) ?? "";
    const tail = value.slice(offset + literal.length);
    if (/[/:@=]/u.test(prefix) || /^\.(?:[a-z0-9]|\p{L}+\.)/iu.test(tail)) continue;
    const matches = ([year,month,day]:number[]) => (!isoY && !y || Number(isoY || y) === year)
      && Number(isoM || m) === month && (!isoD && !d || Number(isoD || d) === day);
    const basis = matches(end) ? "due" : start && matches(start) ? "start" : undefined;
    if (!basis) continue;
    // Do not partially match the month in a longer date that failed to parse.
    if (!isoY && !d && /^\s*\d+\s*일/u.test(tail)) continue;
    slots.push({field,offset,literal,basis,id:[field,offset,literal.length,basis].join(".")});
  }
  return slots;
}

export function dateForSlot(slot: Slot, target: string) {
  if (!opsDate(target)) return slot.literal;
  const [y,m,d] = target.split("-");
  if (!slot.literal.includes("월")) {
    const parts = [y,m,d];
    return slot.literal.replace(/\d+/gu, digits => {
      const value = parts.shift()!;
      return digits.length === 1 ? String(Number(value)) : value;
    });
  }
  return slot.literal.replace(/\d+(?=[년월일])/gu,(number, index: number) => {
    const part = slot.literal[index + number.length];
    const value = part === "년" ? y : part === "월" ? m : d;
    return number.startsWith("0") ? value : String(Number(value));
  });
}

export function repeatDatePlan(original: CopyText, anchor: string | null, date: string,
  preference?: {key:string; revision:number}, range?: {source:string; target:string}): RepeatDatePlan | undefined {
  if (!anchor || !opsDate(anchor) || !opsDate(date)) return;
  const first = range && opsDate(range.source) && range.source < anchor ? range.source : undefined;
  const slots = [...dateSlots("title",original.title,anchor,first), ...dateSlots("memo",original.memo,anchor,first)];
  if (!slots.length) return;
  const keys = slots.map(slot => slot.id);
  const plan: RepeatDatePlan = {original,slots,selected:keys,startOn:range?.target};
  if (!preference || !Number.isSafeInteger(preference.revision) || preference.revision < 1) return plan;
  plan.preference = {...preference,remembered:false};
  try {
    const last = JSON.parse(window.localStorage.getItem(preference.key) ?? "null");
    if (last?.revision === preference.revision && Array.isArray(last.fields) && last.fields.length &&
        last.fields.length <= slots.length && last.fields.every((key:unknown) => typeof key === "string" && keys.includes(key))) {
      plan.selected = keys.filter(key => last.fields.includes(key));
      plan.appliedOn = date;
      plan.preference.remembered = true;
      if (!projectRepeatText(plan)) { plan.appliedOn = undefined; plan.preference.remembered = false; }
    }
  } catch { /* Storage is optional. The plain copy always works. */ }
  return plan;
}

export function projectRepeatText(plan: RepeatDatePlan): CopyText | undefined {
  const result = {...plan.original};
  if (!plan.appliedOn) return result;
  if (!opsDate(plan.appliedOn)) return;
  // Work right to left so replacing 9월 by 10월 cannot shift another slot.
  const selected = new Set(plan.selected);
  for (const slot of [...plan.slots].reverse()) {
    if (!selected.has(slot.id)) continue;
    const {field,offset,literal} = slot;
    const target = slot.basis === "start" ? plan.startOn : plan.appliedOn;
    if (!target || !opsDate(target) || target > plan.appliedOn) return;
    result[field] = result[field].slice(0,offset) + dateForSlot(slot,target) + result[field].slice(offset+literal.length);
  }
  if (result.title.length <= structureLimits.title && result.memo.length <= 2000) return result;
}

export function updateRepeatText(value: CopyText, previous: RepeatDatePlan, next: RepeatDatePlan) {
  const before = projectRepeatText(previous);
  const after = projectRepeatText(next);
  if (!before || !after) return;
  return {
    title: value.title === before.title ? after.title : value.title,
    memo: value.memo === before.memo ? after.memo : value.memo,
  };
}

// Called only after server acknowledgement. Persist slot coordinates, never the source title, memo or date.
export function rememberRepeatDates(plan?: RepeatDatePlan) {
  const preference = plan?.preference;
  if (!plan || !preference?.modified) return true;
  try {
    if (preference.remembered && plan.appliedOn && plan.selected.length) {
      window.localStorage.setItem(preference.key,JSON.stringify({ revision:preference.revision, fields:plan.selected }));
    } else window.localStorage.removeItem(preference.key);
    return true;
  } catch { return false; }
}
