export type DemoKind = "지출품의" | "교육일지";
export type DemoStatus = "작성 중" | "승인 대기" | "승인" | "반려";
export type DemoRole = "작성자 체험" | "검토자 체험";
export type DemoDraft = {
  kind: DemoKind;
  title: string;
  date: string;
  body: string;
  amount: number;
  observation: string;
};
export type DemoDocument = DemoDraft & {
  id: string;
  revision: number;
  status: DemoStatus;
  history: { action: string; note: string }[];
};
export const demoStatuses: DemoStatus[] = [
  "작성 중",
  "승인 대기",
  "승인",
  "반려",
];
export function demoSeed(): DemoDocument[] {
  return [
    {
      id: "SIM-001",
      kind: "지출품의",
      title: "가상 색 카드 구입",
      date: "2026-11-03",
      body: "가상 수업용 색 카드 10묶음 구입 계획입니다. 실제 구매나 결제는 실행하지 않습니다.",
      amount: 50000,
      observation: "",
      revision: 1,
      status: "작성 중",
      history: [{ action: "가상 초안 준비", note: "실제 문서가 아닙니다." }],
    },
    {
      id: "SIM-002",
      kind: "교육일지",
      title: "가상 색 찾기 활동",
      date: "2026-11-03",
      body: "가상 참여자 A·B·C가 색 카드와 주변 사물을 짝지었습니다.",
      amount: 0,
      observation:
        "가상 참여자가 각자의 속도로 활동했습니다. 다음 활동에는 큰 그림 카드를 준비합니다.",
      revision: 1,
      status: "승인 대기",
      history: [
        {
          action: "가상 제출",
          note: "가상 작성자 → 가상 원장 / 실제 승인 요청 없음",
        },
      ],
    },
  ];
}
export function validateDemoDraft(draft: DemoDraft) {
  if (
    !["지출품의", "교육일지"].includes(draft.kind) ||
    !draft.title.trim() ||
    !draft.body.trim()
  )
    throw new Error("문서 제목과 내용을 입력해 주세요.");
  if (
    draft.title.length > 100 ||
    draft.body.length > 1500 ||
    draft.observation.length > 1000
  )
    throw new Error("입력 길이를 줄여 주세요.");
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(draft.date) ||
    !Number.isFinite(new Date(draft.date).getTime()) ||
    new Date(draft.date).toISOString().slice(0, 10) !== draft.date
  )
    throw new Error("문서 날짜를 확인해 주세요.");
  if (
    draft.kind === "지출품의" &&
    (!Number.isSafeInteger(draft.amount) ||
      draft.amount < 1 ||
      draft.amount > 100000000)
  )
    throw new Error("가상 금액은 1원부터 1억 원까지 정수로 입력하세요.");
  if (draft.kind === "교육일지" && !draft.observation.trim())
    throw new Error("가상 관찰 기록을 입력해 주세요.");
}
export function saveDemoDraft(
  doc: DemoDocument | undefined,
  draft: DemoDraft,
  role: DemoRole,
  id: string,
): DemoDocument {
  if (
    role !== "작성자 체험" ||
    (doc && !["작성 중", "반려"].includes(doc.status))
  )
    throw new Error(
      "작성자 체험에서 작성 중 또는 반려 문서만 수정할 수 있습니다.",
    );
  validateDemoDraft(draft);
  return {
    ...draft,
    title: draft.title.trim(),
    body: draft.body.trim(),
    amount: draft.kind === "교육일지" ? 0 : draft.amount,
    id: doc?.id ?? id,
    revision: (doc?.revision ?? 0) + 1,
    status: "작성 중",
    history: [
      ...(doc?.history ?? []),
      {
        action: doc?.status === "반려" ? "반려 후 초안 수정" : "초안 저장",
        note: "이 페이지 메모리에서만 변경",
      },
    ],
  };
}
export function actOnDemo(
  doc: DemoDocument,
  action: "제출" | "승인" | "반려",
  role: DemoRole,
  revision: number,
  note = "",
): DemoDocument {
  if (doc.revision !== revision)
    throw new Error("이미 바뀐 가상 문서입니다. 현재 화면을 확인하세요.");
  if (action === "제출") {
    if (role !== "작성자 체험" || doc.status !== "작성 중")
      throw new Error("작성 중인 초안을 작성자 체험에서 제출하세요.");
    validateDemoDraft(doc);
  } else {
    if (role !== "검토자 체험" || doc.status !== "승인 대기")
      throw new Error("검토자 체험에서 승인 대기 문서만 처리할 수 있습니다.");
    if (action === "반려" && !note.trim())
      throw new Error("수정할 내용을 반려 사유에 적어 주세요.");
  }
  if (note.length > 500)
    throw new Error("검토 의견은 500자 이내로 입력하세요.");
  return {
    ...doc,
    revision: doc.revision + 1,
    status: action === "제출" ? "승인 대기" : action,
    history: [
      ...doc.history,
      {
        action: `모의 ${action}`,
        note: note.trim() || "실제 제출·서명·결제 없음",
      },
    ],
  };
}
