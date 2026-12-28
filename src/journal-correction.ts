import { escapeText as esc } from "./practical-workspace";
import "./journal-correction.css";

// A readable first line keeps older clients and existing free-text memos
// usable. Only exact known labels can select fields. Never use memo text
// as a selector, and never include it in an alert or a printed journal.
const labels = {
  date: "수업일", topic: "교육주제", content: "교육 내용 및 특이사항",
  photo1: "사진 1", photo2: "사진 2", title: "수업명", time: "수업 시간", kind: "활동 구분",
};
export type CorrectionField = keyof typeof labels;
const keys = Object.keys(labels) as CorrectionField[];
const prefix = "[보완 항목 · ";
const separator = " / ";
const known = (field: string): field is CorrectionField => Object.hasOwn(labels, field);

export function writeCorrection(fields: readonly CorrectionField[], memo: string) {
  const names = [...new Set(fields)].filter(known).map(k => labels[k]);
  return (names.length ? prefix + names.join(separator) + "]\n" : "") + memo.trim();
}

export function readCorrection(reason?: string | null): {fields: CorrectionField[]; memo: string} {
  const raw = reason?.trim() ?? "";
  const original = {fields: [], memo: raw};
  const split = raw.indexOf("]\n");
  if (!raw.startsWith(prefix) || split <= prefix.length) return original;
  const fields: CorrectionField[] = [];
  for (const name of raw.slice(prefix.length,split).split(separator)) {
    const key = keys.find(k => labels[k] === name);
    if (!key || fields.includes(key)) return original;
    fields.push(key);
  }
  const memo = raw.slice(split+2).trim();
  return memo ? {fields,memo} : original;
}

export function correctionPicker(fields: readonly CorrectionField[], selected: readonly CorrectionField[]) {
  return `<fieldset class="jc-picker">
    <legend>어디를 고칠까요? <small>여러 개 선택 가능</small></legend>
    <div>${fields.map(key => `<label><input type="checkbox" data-correction-field="${key}" value="${key}"
        ${selected.includes(key) ? "checked" : ""}><span>${labels[key]}</span></label>`).join("")}</div>
  </fieldset>`;
}

export function correctionTargets(root: HTMLElement): CorrectionField[] {
  return Array.from(root.querySelectorAll<HTMLInputElement>("[data-correction-field]:checked"), box => box.value).filter(known);
}

export function markCorrection(root: HTMLElement, fields: readonly CorrectionField[]) {
  const note = root.querySelector(".jc-note");
  for (const node of Array.from(root.querySelectorAll<HTMLElement>("[data-correct-area]"))) {
    const key = node.dataset.correctArea || "";
    const on = known(key) && fields.includes(key);
    node.classList.toggle("jc-mark", on);
    node.querySelectorAll("textarea,input,select").forEach(control => {
      const ids = new Set((control.getAttribute("aria-describedby") || "").split(" ").filter(Boolean));
      if (on && note) ids.add("jc-memo"); else ids.delete("jc-memo");
      if (ids.size) control.setAttribute("aria-describedby",[...ids].join(" "));
      else control.removeAttribute("aria-describedby");
    });
  }
}

export function correctionNote(reason?: string | null) {
  const { fields, memo } = readCorrection(reason);
  return memo ? `<aside class="jc-note" id="jc-memo" aria-label="보완 요청 메모">
    <strong>보완 요청</strong>${fields.map(k => `<span>${labels[k]}</span>`).join("")}
    <p>${esc(memo)}</p></aside>` : "";
}
