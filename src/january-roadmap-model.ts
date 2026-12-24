import type { JanuaryGuide } from "./january-roadmap-guides";
import type { SharedDuty } from "./shared-staff-duty-api";
import { workflowProcedures, type WorkflowStart } from "./staff-workflow-model";

export type JanuaryPlan = Pick<JanuaryGuide, "title" | "goal" | "weeks">;

export const januarySection = "2027년 1월 방학 로드맵";
// Use the three required general workflow keys and an extra review stage.
export const januaryWeeks = [
  { key: "prepare", title: "현황 파악", start: "2027-01-04", end: "2027-01-08", evidence: "현재 절차와 문제를 재현한 예시" },
  { key: "run", title: "개선안 만들기", start: "2027-01-11", end: "2027-01-15", evidence: "바꿀 화면이나 서식의 시안과 사용 순서" },
  { key: "review", title: "동료와 검증", start: "2027-01-18", end: "2027-01-22", evidence: "예시별 확인 결과와 수정 사항" },
  { key: "evidence", title: "결과 공유", start: "2027-01-25", end: "2027-01-29", evidence: "최종 결과물과 남은 과제" },
] as const;

export function januaryWorkflow(plan: JanuaryPlan): WorkflowStart {
  return {
    category: "general", mode: "new", year: 2027, basisVersion: workflowProcedures.general.version, sourceCaseId: null,
    steps: januaryWeeks.map(({key, title, evidence}, i) => ({
      key, title: `${i + 1}주차 · ${title}`, requirement: "required",
      subtasks: [{key: "weekly", title: plan.weeks[i].trim(), done: false, important: true, evidenceHint: evidence}],
    })),
    dotPlans: januaryWeeks.map(({key, start, end}) => ({
      stepKey: key, dotKey: "weekly", startOn: start, dueOn: end, occurrenceOn: null, assigneeId: null, note: "",
    })),
  };
}

export function januaryMemo(plan: JanuaryPlan, guide?: JanuaryGuide) {
  return [januarySection, guide && `추천 과제 · ${guide.area} · ${guide.title}`, `완료 기준 · ${plan.goal.trim()}`]
    .filter(Boolean).join("\n");
}

type Duty = Pick<SharedDuty, "structure" | "metadata" | "title">;
export function isJanuaryDuty(task: Duty) {
  return task.structure?.section === januarySection || task.metadata?.memo.startsWith(januarySection + "\n");
}

export function matchesJanuaryGuide(task: Duty, guide: JanuaryGuide) {
  return isJanuaryDuty(task) && (task.title === guide.title ||
    task.metadata?.memo.split("\n")[1] === `추천 과제 · ${guide.area} · ${guide.title}`);
}

export function validJanuaryPlan(input: unknown): input is JanuaryPlan {
  const plan = input as Partial<JanuaryPlan> | null;
  const singleLine = (v: unknown) => typeof v === "string" && v.length <= 200 && !/[\u0000-\u001f\u007f]/u.test(v);
  return !!plan && singleLine(plan.title) && typeof plan.goal === "string" && plan.goal.length <= 1000 &&
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(plan.goal) &&
    Array.isArray(plan.weeks) && plan.weeks.length === januaryWeeks.length && plan.weeks.every(singleLine);
}
