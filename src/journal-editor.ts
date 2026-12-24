import { compareEducationPrograms, educationProgramTitle } from "./education-order";
import { seoulToday } from "./directory-presentation";
import { escapeText as esc } from "./practical-workspace";
import { journalSessions, type JournalRecord, type JournalProgramRow, type JournalSnapshot } from "./journal-model";
import { journalLimits } from "./structured-journal";
import type { PaperEntry } from "./journal-paper";

export function journalDate(row: JournalProgramRow, n: number) { return [...row.data.sessionDates].sort()[n - 1]; }
export function journalDue(row: JournalProgramRow, n: number, today = seoulToday()) {
  const date = journalDate(row, n);
  return n >= 1 && n <= journalSessions(row) && (!row.data.sessionDates.length || !!date && date <= today);
}
export function journalTimeline(data: JournalSnapshot, p: JournalProgramRow, preserve=0) {
  const records = new Map(data.journals.filter(r => r.programId === p.id && r.instructorId === p.instructorId).map(r => [r.session, r]));
  const dates = [...p.data.sessionDates].sort(), today = seoulToday();
  const planned = journalSessions(p);
  return Array.from({ length: Math.max(planned, preserve, ...records.keys()) }, (_,i) => {
    const n = i + 1, record = records.get(n), date = record?.sessionDate ?? dates[i];
    const changed = n>planned || !!record?.sessionDate && record.sessionDate!==dates[i];
    const due = !changed && (!dates.length || !!date && date <= today);
    const label = record ? ({ draft: "작성 중", returned: "보완 요청", submitted: "제출 완료", reviewed: "검토 완료", approved: "승인 완료" })[record.status]
      : !p.instructorId ? "강사 미배정" : due ? "미작성" : date ? "수업 예정" : "일정 미정";
    return { n, record, date, due, label, changed };
  });
}
export function journalResume(data: JournalSnapshot) {
  const choices = data.programs.filter(p => p.instructorId).flatMap(p => journalTimeline(data,p)
    .map(({n,record,date,due}) => ({
      id:p.id, n, date, updated:record?.updatedAt ?? "",
      priority: due && p.canWrite && record?.status === "returned" ? 0
        : due && p.canWrite && record?.status === "draft" ? 1
        : record?.canReview && record.status==='submitted' || record?.canApprove && record.status==='reviewed' ? 2
        : due && !record ? 3 : record ? 4 : 5,
    })));
  return choices.sort((a,b) => a.priority-b.priority || b.updated.localeCompare(a.updated) ||
    (a.date || "9999").localeCompare(b.date || "9999") || a.n-b.n)[0];
}
export const journalStamp = (date: string) => new Date(date).toLocaleString("ko-KR", {
  timeZone:"Asia/Seoul", month:"numeric", day:"numeric", hour:"2-digit", minute:"2-digit",
});
const disabled = (v:boolean) => v ? "disabled" : "";
const option = (id:string, text:string, current:boolean) => `<option value="${esc(id)}" ${current?"selected":""}>${esc(text)}</option>`;
const programName = (p: JournalProgramRow) => [educationProgramTitle(p.data.title), p.data.academicYear + "년 " + p.data.semester + "학기",
  ("일월화수목금토"[p.data.weekday] || "") + " " + p.data.startTime, p.data.instructorName || "강사 미배정"].join(" · ");

export function journalPhotos(photos: PaperEntry["photos"], editable:boolean, paths: JournalRecord["photos"]) {
  return photos.map((url,i) => `<div>
    <label class="jw-photo">${url ? `<img src="${esc(url)}" alt="교육사진 ${i+1}">` :
      `<span>${paths[i] ? "사진 확인 중" : editable ? "+ 사진 "+(i+1) : "사진 없음"}</span>`}
      ${editable ? `<input type="file" aria-label="교육사진 ${i+1} ${url?"교체":"추가"}" accept="image/jpeg,image/png,image/webp" data-photo="${i}">` : ""}
    </label>${editable && (url || paths[i]) ? `<button type="button" data-remove="${i}">사진 ${i+1} 빼기</button>` : ""}
  </div>`).join("");
}
export function journalEditor(data: JournalSnapshot, p: JournalProgramRow, session: number, draft: PaperEntry, paths:JournalRecord["photos"], reason:string) {
  const rows = journalTimeline(data,p,session), row = rows[session-1], r = row.record;
  const editable = !!p.instructorId && p.canWrite && row.due && (!r || ["draft","returned"].includes(r.status));
  const review = data.canReview && r?.canReview && r.status === "submitted";
  const approve = data.canApprove && r?.canApprove && r.status === "reviewed";
  const count = rows.filter(x => x.record && ["submitted","reviewed","approved"].includes(x.record.status)).length;
  const room = p.data.room, attendance = p.attendanceByDate?.[row.date];
  const field = (id: "topic"|"content", label:string) => `<label class="jw-field"><span>${label}<small data-count="${id}">${Array.from(draft[id]).length} / ${journalLimits[id].maximum}</small></span>
    <textarea data-sj-field="${id}" aria-label="${label}" rows="${id==="topic"?1:6}" ${editable?"":"readonly"}>${esc(draft[id])}</textarea></label>`;
  return `<div class="jw-selectors">
    <label>담당 수업<select id="sj-program">${[...data.programs].sort(compareEducationPrograms).map(q=>option(q.id, programName(q), q.id===p.id)).join("")}</select></label>
    <label>강의 선택<select id="jw-session">${rows.map(t=>option(String(t.n),`${t.n}강 · ${t.date || "일정 미정"} · ${t.label}`, t.n===session)).join("")}</select></label>
    <div class="jw-step"><button data-step="-1" aria-label="이전 강의" ${disabled(session===1)}>‹</button><button data-step="1" aria-label="다음 강의" ${disabled(session===rows.length)}>›</button></div>
  </div>
  <div class="jw-body">
    <section class="jw-card jw-editor">
      <div class="jw-title"><h2>${session}강 <span class="jw-badge" data-state="${r?.status??"empty"}">${row.label}</span></h2><small>제출 ${count} / ${rows.length}강</small></div>
      <p class="jw-meta">${esc([row.date || "일정 미정",p.data.startTime+"~"+p.data.endTime,room,attendance===undefined?"출결 미확정":"출석 "+attendance+"명"].filter(Boolean).join(" · "))}</p>
      ${r?.submittedByStaff ? "<p>직원 대리 제출</p>" : ""}
      ${r?.reason ? `<p class="jw-warning"><b>보완 요청</b>　${esc(r.reason)}</p>` : ""}
      ${!p.instructorId ? '<p class="jw-warning">강사 명부에서 담당 강사를 연결해 주세요.</p>' : row.changed ? '<p class="jw-warning">일정이 변경된 강의입니다. 기존 수업일 기준으로 표시합니다.</p>' : !row.due && !r ? '<p class="jw-warning">수업일이 되면 작성할 수 있습니다.</p>' : ""}
      ${field("topic","교육주제")}${field("content","교육 내용 및 특이사항")}
      <div class="jw-label">교육사진 ${editable?"<small>선택 · 가로 2:1</small>":""}</div>
      <div class="jw-photos">${journalPhotos(draft.photos,editable,paths)}</div>
      <div class="jw-footer">
        <p data-jw-message role="status" aria-live="polite"></p>
        ${editable && data.canManage ? "<small>대리로 작성하거나 제출한 일지는 본인이 결재할 수 없습니다.</small>" : ""}
        ${editable ? `<div class="jw-actions"><button data-action="save" class="jw-primary">${session}강 저장</button>
          <button data-action="submit">${r?.status==="returned"?"다시 제출":"제출하기"}</button></div>` : ""}
        ${review || approve ? `<div class="jw-actions"><button data-action="${approve?"approve":"review"}" class="jw-primary">${approve?"최종 승인":"검토 완료"}</button>
          <button data-return>보완 요청</button></div>
          <div class="jw-reason" ${reason?"":"hidden"}><label>보완할 내용<textarea rows="3" maxlength="500">${esc(reason)}</textarea></label><button data-action="return">보완 요청 보내기</button></div>` : ""}
      </div>
    </section>
    <div class="jw-side">
      <details class="jw-card jw-paper" ${window.innerWidth>1040?"open":""}><summary>인쇄 양식 · ${Math.floor((session-1)/2)*2+1}${Math.ceil(session/2)*2<=rows.length?"·"+Math.ceil(session/2)*2:""}강</summary>
        <div class="sj-preview-viewport"></div>
        ${data.canManage ? `<div class="jw-actions"><button data-sj-print="single">현재 A4 인쇄·PDF</button><button data-sj-print="bundle">표지·목차 포함</button><button data-sj-print="six">6쪽 모아찍기</button></div>` : ""}
      </details>
      <details class="jw-card jw-list"><summary>전체 강의 · ${rows.length}강</summary><div>${rows.map(t=>`<button data-session="${t.n}" aria-pressed="${t.n===session}">${t.n}강 · ${esc(t.date||"일정 미정")}<b>${t.label}</b></button>`).join("")}</div></details>
    </div>
  </div>`;
}
