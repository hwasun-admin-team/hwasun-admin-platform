import { type AdministrationScreen } from "./administration-catalog";
import { escapePageText as esc } from "./role-page-groups";
import "./workflow-entry.css";

/** Proposals only. A guide cannot grant access, load data, submit or approve a record. */
export type WorkflowStep = {
  source: string;
  input: string;
  verify: string;
  handoff: string;
};

export type WorkflowPlan = {
  purpose: string;
  form: string;
  owner: string;
  steps: Readonly<Record<string, WorkflowStep>>;
};

function explain(step: WorkflowStep) {
  const fields = [
    ["먼저 볼 원본", step.source], ["새로 적을 내용", step.input],
    ["확인할 점", step.verify], ["다음 업무", step.handoff],
  ];
  return `<dl class="workflow-step-fields">${fields.map(([name, value]) =>
    `<div><dt>${esc(name)}</dt><dd>${esc(value)}</dd></div>`).join("")}</dl>`;
}

/** Keep the route's existing tab names, order and keyboard bindings. */
export function workflowEntry(screen: AdministrationScreen, plan: WorkflowPlan, actions: string) {
  const id = "workflow-" + screen.id;
  const tabs = screen.tabs;
  const firstTab = id + "-tab-0";
  return `<section class="admin-screen workflow-entry" data-admin-screen="${esc(screen.id)}" aria-labelledby="${id}-heading">
    <header class="admin-heading">
      <div class="admin-heading-copy"><h1 id="${id}-heading">${esc(screen.title)}</h1>
      <p>${esc(plan.purpose)}</p></div>
    </header>
    ${actions}
    <section class="admin-card workflow-steps" aria-label="업무별 작성 안내">
      <div class="workflow-instructions"><span>양식 검토안</span>
        <h2>${esc(plan.form)}</h2>
        <button class="admin-button" type="button" data-workflow-form="${esc(screen.id)}" aria-haspopup="dialog">빈 양식 보기</button>
        <p>${esc(plan.owner)}</p></div>
      <p role="status" data-workflow-error></p>
      <div class="admin-status-tabs" role="tablist" aria-label="${esc(screen.title)} 보기">${tabs.map((tab, index) =>
        `<button type="button" role="tab" id="${id}-tab-${index}" data-admin-tab="${esc(tab)}" aria-controls="${id}-panel"
          aria-selected="${index === 0}" tabindex="${index === 0 ? 0 : -1}" class="${index === 0 ? "is-active" : ""}">${esc(tab)}</button>`).join("")}</div>
      <div id="${id}-panel" role="tabpanel" tabindex="0" aria-labelledby="${firstTab}">
        <h3 data-admin-view-title class="sr-only">${esc(tabs[0])}</h3>
        ${tabs.map((tab, index) => `<div data-workflow-step="${esc(tab)}"${index ? " hidden" : ""}>${explain(plan.steps[tab])}</div>`).join("")}
      </div>
    </section>
  </section>`;
}
