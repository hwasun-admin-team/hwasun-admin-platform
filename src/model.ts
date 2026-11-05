export const statuses = ["접수", "검토", "개발", "검수", "완료"] as const;
export type Status = (typeof statuses)[number];
export type Task = {
  id: string;
  revision?: number;
  title: string;
  phase: string;
  owner: string;
  status: Status;
  blocked: string;
};
export type Feedback = {
  id: string;
  revision?: number;
  page: string;
  version: string;
  target: string;
  description: string;
  kind: string;
  author: string;
  status: Status;
  createdAt: string;
  verifiedVersion?: string;
  result?: string;
};
export type Decision = {
  id: string;
  revision?: number;
  title: string;
  detail: string;
  resolved: boolean;
};
export type State = {
  schemaVersion: 1;
  tasks: Task[];
  feedback: Feedback[];
  decisions: Decision[];
  phases?: string[];
  replies?: { id: string; feedbackId: string; author: string; body: string }[];
  reviews?: {
    id: string;
    feedbackId: string;
    reviewer: string;
    version: string;
    result: string;
    createdAt: string;
  }[];
};
export const previewVersion = "sample-0.2";
export const targets: Record<string, string> = {
  "lesson-summary": "수업 기본정보",
  "lesson-activity": "활동 내용",
  "lesson-observation": "관찰 기록",
};
export const seed: State = {
  schemaVersion: 1,
  tasks: [
    {
      id: "T01",
      title: "사업 방향과 참여 방법 정리",
      phase: "01 공동제작 기반",
      owner: "통합 담당자",
      status: "완료",
      blocked: "",
    },
    {
      id: "T02",
      title: "교육일지 샘플 화면 검토",
      phase: "01 공동제작 기반",
      owner: "개발 참여자 1",
      status: "검수",
      blocked: "",
    },
    {
      id: "T03",
      title: "개발용 공용 DB와 접근권한 연결",
      phase: "02 공동 저장",
      owner: "개발 참여자 2",
      status: "검토",
      blocked: "시험 계정·회원 배정 및 실제 두 사용자 검증 대기",
    },
    {
      id: "T04",
      title: "교육일지 · 사진 · A4 출력 설계",
      phase: "03 행정 업무",
      owner: "미배정",
      status: "접수",
      blocked: "",
    },
    {
      id: "T05",
      title: "내부 승인 · 지출품의 설계",
      phase: "03 행정 업무",
      owner: "미배정",
      status: "접수",
      blocked: "",
    },
    {
      id: "T06",
      title: "바코드 입고 · 배부 · 반납 · 소모품 설계",
      phase: "04 물품 관리",
      owner: "미배정",
      status: "접수",
      blocked: "",
    },
  ],
  feedback: [
    {
      id: "F-demo",
      page: "lesson",
      version: "sample-0.1",
      target: "lesson-observation",
      description: "관찰 기록의 설명을 더 쉽게 써 주세요.",
      kind: "제안",
      author: "검수 참여자",
      status: "검수",
      createdAt: "2026-11-03T00:00:00Z",
    },
  ],
  decisions: [
    {
      id: "D01",
      title: "교육·예산 공통 항목과 첫 작업 확인",
      detail:
        "가상 결정 예시: 교육 주도·행정예산 주도가 공통 식별자와 완료 기준을 정리하고 전체관리자가 연결 기준을 조율합니다.",
      resolved: false,
    },
    {
      id: "D02",
      title: "실제 금전 결제는 범위에서 제외",
      detail: "내부 지출품의와 승인만 향후 검토합니다.",
      resolved: true,
    },
  ],
};
export function progress(tasks: Task[]) {
  return tasks.length
    ? Math.round(
        (tasks.filter((t) => t.status === "완료").length / tasks.length) * 100,
      )
    : 0;
}
export function addFeedback(
  state: State,
  input: Omit<Feedback, "id" | "createdAt" | "status">,
): State {
  const description = input.description.trim();
  if (!description || description.length > 1000)
    throw new Error("의견은 1~1,000자로 입력해 주세요.");
  if (
    !Object.hasOwn(targets, input.target) ||
    input.page !== "lesson" ||
    input.version !== previewVersion
  )
    throw new Error("현재 화면에서 위치를 다시 선택해 주세요.");
  if (
    state.feedback.some(
      (f) =>
        f.page === input.page &&
        f.version === input.version &&
        f.target === input.target &&
        f.description === description &&
        f.author === input.author &&
        f.kind === input.kind,
    )
  )
    throw new Error("이미 등록한 의견입니다. 의견 목록에서 확인해 주세요.");
  return {
    ...state,
    feedback: [
      {
        ...input,
        description,
        id: crypto.randomUUID(),
        createdAt: new Date().toISOString(),
        status: "접수",
      },
      ...state.feedback,
    ],
  };
}
