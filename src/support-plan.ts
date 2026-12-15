import type { PeopleSnapshot } from "./people-types";
import { escapeText as esc } from "./practical-workspace";
const items = ["의사소통·쉬운 설명 지원","시각·청각 정보 접근 지원","이동·자세·보조기기 지원","감각 자극·휴식 환경 조정","주의집중·과제 단계화 지원","일상생활·자기관리 지원","사회적 상호작용·정서 지원","안전·이동·활동 지원","보조인력·개별 학습 지원","교재·기자재·좌석·시간 조정"];

type Selection = { actor: string; projectId: string; personId: string };
const controls = "[data-sp-field], [data-sp-item], #sp-none";
type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

function updateStatus(host: HTMLElement) {
  const count = host.querySelectorAll("[data-sp-item]:checked").length;
  const state = host.querySelector("#sp-none:checked") ? "추가 지원 필요 없음" : count ? "지원 항목 선택" : "미평가";
  const status = host.querySelector("[role=status]");
  if (status) status.textContent = `현재 선택 ${count}개 · ${state}`;
}

function hasInput(host: HTMLElement) {
  return Array.from(host.querySelectorAll<Field>(controls)).some(field => {
    if (field instanceof HTMLInputElement && field.type === "checkbox") return field.checked;
    if (field instanceof HTMLSelectElement) return field.selectedIndex > 0;
    return field.value !== "";
  });
}

export class SupportPlan {
  private selected?: Selection;
  constructor(private context: () => PeopleSnapshot | null, private actor: () => string = () => "") {}

  clearPrivate() { this.selected = undefined; }

  private valid(snapshot: PeopleSnapshot | null, choice: Selection) {
    return choice.actor === this.actor() && snapshot?.projectId === choice.projectId &&
      snapshot.people.some(p => p.kind === "learner" && p.id === choice.personId);
  }

  // Copy controls only across a synchronous redraw of this same authorized screen.
  // The class keeps neither the notes nor a cache of previous learners' answers.
  preserve(root: HTMLElement) {
    const choice = this.selected;
    const host = root.querySelector<HTMLElement>("#support-plan");
    if (!host || !choice || !this.valid(this.context(), choice) ||
        host.querySelector<HTMLSelectElement>("#sp-person")?.value !== choice.personId) return;
    return () => {
      const next = root.querySelector<HTMLElement>("#support-plan");
      if (!next || choice !== this.selected || !this.valid(this.context(), choice) ||
          next.querySelector<HTMLSelectElement>("#sp-person")?.value !== choice.personId) return;
      const previous = host.querySelectorAll<Field>(controls);
      const fields = next.querySelectorAll<Field>(controls);
      if (previous.length !== fields.length) return;
      fields.forEach((field, index) => {
        const old = previous[index];
        if (old.type !== field.type || old.dataset.spField !== field.dataset.spField ||
            old.dataset.spItem !== field.dataset.spItem || old.id !== field.id) return;
        if (old instanceof HTMLInputElement && field instanceof HTMLInputElement && field.type === "checkbox")
          field.checked = old.checked;
        else field.value = old.value;
      });
      updateStatus(next);
    };
  }

  view() {
    const snapshot = this.context();
    if (this.selected && !this.valid(snapshot, this.selected)) this.clearPrivate();
    const learners = snapshot?.people.filter(p => p.kind === "learner") ?? [];
    const person = learners.find(p => p.id === this.selected?.personId);
    const disability = snapshot?.fields.filter(f => /장애.*유형/.test(f.data.label))
      .map(f => String(person?.data.extraValues[f.id] || "")).filter(Boolean).join(" · ");
    return `<section id="support-plan">
      <h1>상담·지원</h1><h2>개인별 교육지원계획</h2>
      <p>개별 목표 → 필요한 지원 → 실행 기록 → 정기 점검 → 증빙 이력의 순서로 관리합니다.</p>
      <p class="ap-notice" id="sp-notice">설계 초안 · 서버 저장 전. 이 화면을 떠나면 입력 내용이 사라집니다.
      장애유형으로 지원을 자동 판정하지 않으며 본인 의견·관찰·확인된 필요를 기록합니다.</p>
      <label>교육생<select id="sp-person" aria-describedby="sp-notice"><option value="">교육생 선택</option>
      ${learners.map(p => `<option value="${esc(p.id)}" ${p.id === person?.id ? "selected" : ""}>${esc(p.data.name)}</option>`).join("")}</select></label>
      ${person ? `<p>확인된 장애유형: ${esc(disability || "미입력 · 추정하지 않음")}</p>` :
        `<p>${learners.length ? "교육생을 먼저 선택하면 해당 교육생 기준으로 작성합니다." : "교육생 명부 조회 권한 확인 후 개인을 선택하세요."}</p>`}
      <div class="sp-grid">
        <label>계획일<input type="date" data-sp-field="plan"></label>
        <label>다음 점검일<input type="date" data-sp-field="check"></label>
        <label>목표·본인 희망<textarea rows="3" data-sp-field="goal" placeholder="교육 참여 목표와 본인·보호자 의견"></textarea></label>
        <label>관찰·지원 근거<textarea rows="3" data-sp-field="evidence" placeholder="진단 추정 대신 실제 관찰과 확인한 필요"></textarea></label>
      </div>
      <fieldset><legend>필요한 지원 · 복수 선택</legend>
        <label><input id="sp-none" type="checkbox">현재 추가 지원 필요 없음</label>
        ${items.map((item, i) => `<label><input type="checkbox" data-sp-item="${i}">${item}</label>`).join("")}
      </fieldset>
      <div class="sp-grid">
        <label>실행 조치·담당자<textarea rows="3" data-sp-field="action"></textarea></label>
        <label>점검 결과·다음 조치<textarea rows="3" data-sp-field="next"></textarea></label>
        <label>이행 상태<select data-sp-field="state"><option>계획</option><option>실행 중</option><option>점검 필요</option><option>완료</option></select></label>
        <label>증빙 연결<input placeholder="보호 보관함 문서 연결 준비" disabled></label>
      </div>
      <p role="status">현재 선택 0개 · 미평가</p>
      <button disabled>개인 이력 저장 · 서버 연결 준비</button>
      <details><summary>이력·통계·교육청 증빙 설계</summary><ul><li>교육생 ID·계획 버전·작성자·작성일·점검일·변경 사유·증빙 버전을 보존하며 과거 계획을 덮어쓰지 않습니다.</li><li>항목별 인원·실행률·미조치·기간별 변화를 집계합니다. 복수 선택은 합계가 전체 인원을 넘을 수 있습니다.</li><li>평가한 사람을 분모로 사용하고 미평가·필요 없음·자료 누락을 구분합니다. 같은 기간 중복 계획은 최신 승인본을 사용합니다.</li><li>기관 승인 역할과 개인별 접근 권한을 적용합니다. 교육청 제출본은 필요한 항목과 기간만 검토·승인 후 생성합니다.</li><li>본 화면은 교육청 지정 서식 준수를 확인한 결과가 아닙니다. 지정 양식 수령 시 항목을 대조합니다.</li></ul></details>
    </section>`;
  }

  bind(root: HTMLElement) {
    const host = root.querySelector<HTMLElement>("#support-plan");
    const person = host?.querySelector<HTMLSelectElement>("#sp-person");
    const none = host?.querySelector<HTMLInputElement>("#sp-none");
    if (!host || !person || !none) { this.clearPrivate(); return; }
    const snapshot = this.context();
    const projectId = snapshot?.projectId;
    const actor = this.actor();
    const choice = this.selected;
    person.onchange = () => {
      if (!host.isConnected || this.selected !== choice) return;
      const target = person.value;
      if (target === (choice?.personId ?? "")) return;
      const live = this.context();
      const valid = actor === this.actor() && projectId && live?.projectId === projectId &&
        (!choice || this.valid(live, choice)) &&
        (!target || live.people.some(p => p.id === target && p.kind === "learner"));
      if (valid && hasInput(host) && !window.confirm("교육생을 바꾸면 저장되지 않은 입력 내용과 지원 선택이 지워집니다. 지우고 이동할까요?")) {
        person.value = choice?.personId ?? "";
        person.focus({ preventScroll: true });
        return;
      }
      this.selected = valid && projectId && target ? { actor, projectId, personId: target } : undefined;
      host.outerHTML = this.view();
      this.bind(root);
      root.querySelector<HTMLSelectElement>("#sp-person")?.focus({ preventScroll: true });
    };
    const choices = host.querySelectorAll<HTMLInputElement>("[data-sp-item]");
    choices.forEach(input => input.onchange = () => {
      if (input.checked) none.checked = false;
      updateStatus(host);
    });
    none.onchange = () => {
      if (none.checked) choices.forEach(input => input.checked = false);
      updateStatus(host);
    };
  }
}
