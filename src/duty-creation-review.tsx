import { dutyBandPalette } from "./shared-duty-calendar-colors";
import { dailyDotRange } from "./workflow-dot-rounds";
import type { SharedDutyCalendarSettings, SharedDutyStructure } from "./shared-staff-duty-api";
import type { RegistrationStageChoice } from "./shared-duty-registration-links";
import type { WorkflowDesign } from "./staff-workflow-received-plan";
import "./duty-creation-review.css";

type Review = {
  title: string; section: string; middle: string; shape: "dot" | "bar"; calendar: SharedDutyCalendarSettings; dueOn: string;
  checks: SharedDutyStructure["checklist"]; workflow: WorkflowDesign | null; parent?: RegistrationStageChoice;
  owner: string; team?: string | null; coworkers: string[]; person: (id: string) => string; recipients: string[];
  requestCount: number; onSample?: () => void; trash?: boolean; issue?: string;
};

function period(start?: string | null, end?: string | null) {
  if (start && end && start !== end) return start + " ~ " + end + " (종료일 포함)";
  return end || (start ? start + " 시작 · 마감 미정" : "날짜 미정");
}

export function DutyCreationReview(props: Review) {
  const { title, calendar: c, dueOn, shape, workflow, checks, parent, owner, team, recipients, issue } = props;
  const plans = new Map(workflow?.dotPlans?.map(p => [JSON.stringify([p.stepKey,p.dotKey]), p]));
  const dots = workflow?.steps.flatMap(step => (step.subtasks ?? []).map(dot =>
    ({ step, dot, plan: plans.get(JSON.stringify([step.key,dot.key])) }))) ?? [];
  const placed = dots.reduce((sum, {plan}) => sum + (plan?.daily ? dailyDotRange(plan).count
    : plan?.startOn || plan?.dueOn ? 1 : 0), 0);
  const hasSeries = dots.some(({plan}) => plan?.daily);
  const extra = checks.filter(row => row.schedule?.startOn || row.schedule?.dueOn);
  const repeat = c.recurring && c.repeat && ({ daily: "매일", weekly: "매주", monthly: "매월" })[c.repeat];
  const sample = title.startsWith("[연습] ");
  const assigned = [owner, ...props.coworkers].join(", ");
  const dailyEligible = repeat && shape === "dot" && !workflow && checks.every(row => !row.schedule && row.childKind === "dot");
  const counts = [
    shape === "bar" ? "띠 1" : "점 1",
    dots.length ? "단계 점 " + dots.length : "",
    hasSeries ? "달력 " + placed + "건" : "",
    checks.length ? "체크 " + checks.length : "",
    dailyEligible ? "날짜별 완료" : repeat || "",
  ].filter(Boolean).join(" · ");
  return <details className="duty-create-review" aria-label="저장 전 미리보기" data-shape={shape} data-stage-dots={dots.length}
    data-scheduled-dots={placed} data-checks={checks.length} data-start={c.startOn || undefined} data-due={dueOn || undefined}
    data-parent-id={parent?.caseId} data-parent-step={parent?.stepKey} data-valid={!issue}>
    <summary><span>저장 전 미리보기</span><strong aria-live="polite">{counts}</strong></summary>
    <div className="dcr-body">
      {issue && <strong className="dcr-error">{issue}</strong>}
      <div className="dcr-task">
        <strong><i aria-hidden="true" />{title || "업무명 입력 필요"}</strong>
        <span>{period(c.startOn,dueOn)}</span>
        <span>{[c.startTime,c.endTime].filter(Boolean).join(" ~ ") || "시간 없음"}
          {repeat && " · " + repeat + (c.repeatRule?.until ? " · " + c.repeatRule.until + "까지" : "")}</span>
        {!c.startOn && !dueOn && <span>날짜를 정하면 달력에 표시됩니다.</span>}
        {repeat && shape === "dot" && <span>{dailyEligible
          ? checks.length ? "대표 담당자가 그날의 항목을 모두 체크한 뒤 ‘이날 완료’를 눌러요. 다음 날은 새로 시작해요."
            : "대표 담당자가 날짜별로 완료하거나 되돌릴 수 있어요."
          : "단계나 별도 일정이 있는 항목은 해당 일정에서 완료해요."}</span>}
        {parent && <span>상위 업무 · {parent.parentTitle} › {parent.stageTitle || "단계 선택 필요"}</span>}
      </div>
      {!!workflow?.steps.length && <div className="dcr-steps">
        <strong>{workflow.steps.length}단계 · 점 업무 {dots.length}개 · 달력 표시 {placed}개</strong>
        {workflow.steps.map(step => <section key={step.key} data-stage-id={step.key}>
          <strong>{step.title || "단계명 필요"}</strong>
          {dots.filter(d => d.step === step).map(({dot,plan}) =>
            <div key={dot.key} data-dot-id={dot.key} data-start={plan?.startOn || undefined} data-due={plan?.dueOn || undefined}
              data-repeat={plan?.daily ? "daily" : undefined}>
              <span>{dot.title}</span>
              <small>{plan?.daily && <strong>매일 {dailyDotRange(plan).count}회 · 날짜별 완료<br/></strong>}
                {plan?.startOn || plan?.dueOn ? period(plan.startOn,plan.dueOn) : "날짜 미정 · 단계에만 표시"}
                {plan?.assigneeId && " · 요청 대상 " + props.person(plan.assigneeId)}</small>
            </div>)}
        </section>)}
      </div>}
      {!!checks.length && <div><strong>체크리스트 {checks.length}개</strong>
        <p>{extra.length ? "지정한 일정 " + extra.length + "개만 달력에 따로 표시합니다." : "업무 안에서만 확인해요. 달력에 일정이 더 생기지 않아요."}</p>
        <ul>{checks.map((check,i) => <li key={i}>{check.title}{check.schedule && " · " + period(check.schedule.startOn, check.schedule.dueOn)}</li>)}</ul>
      </div>}
      <dl>
        <dt>분류</dt><dd>{[props.section,props.middle].filter(Boolean).join(" › ") || "미지정 · 선택 사항"}</dd>
        <dt>주관</dt><dd>{c.bandScope ? dutyBandPalette[c.bandScope].label : "미지정"}</dd>
        <dt>담당</dt><dd>{assigned}</dd>
        <dt>열람</dt><dd>담당자와 권한이 있는 관리자{team ? " · " + team + " 공유" : " · 팀 공유 안 함"}</dd>
        <dt>협조 요청</dt><dd>{recipients.length ? recipients.join(", ") + " · 총 " + props.requestCount + "건" : "요청 없음"}</dd>
        <dt>저장 위치</dt><dd>담당자 업무 목록{(dueOn || c.startOn) && " · 캘린더"}{workflow && " · 업무 보관함"}</dd>
      </dl>
      {props.onSample && !!title && <div>
        <button type="button" aria-pressed={sample} onClick={props.onSample}>{sample ? "연습 표시 해제" : "제목에 [연습] 붙이기"}</button>
        {sample && <p>저장하면 실제 업무로 등록됩니다.{props.trash && " 업무 삭제 후 휴지통에서 복원할 수 있어요."}</p>}
      </div>}
    </div>
  </details>;
}
