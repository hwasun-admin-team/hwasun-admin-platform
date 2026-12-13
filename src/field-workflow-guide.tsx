import "./field-workflow-guide.css";

const guides = {
  receiving: {
    label: "입고 검수 흐름 보기",
    start: "발주 목록에서 입고 검수 열기",
    check: "발주 물품·규격·단위와 실제 납품을 대조합니다.",
    question: "발주 물품이 맞고 받은 수량이 잔량 이내인가요?",
    accepted: {
      title: "받은 수량만 등록",
      text: "실수령 수량을 입력하고 확인란을 선택한 뒤 ‘등록 · QR 라벨 받기’를 누르세요. 일부만 받았다면 남은 수량이 같은 발주에 남습니다.",
    },
    exception: {
      title: "입고 보류",
      text: "다른 물품은 별도 입고로 처리하세요. 수량이 잔량을 넘거나 잔량이 바뀌었다면 발주 상세의 기존 입고와 미입고 수량을 다시 대조하세요.",
    },
    reminders: [
      { title: "저장 결과를 받지 못함", text: "‘같은 요청 결과 다시 확인’을 누르세요. 이미 저장된 입고는 발주 상세의 ‘연결된 입고’에서 확인할 수 있습니다." },
      { title: "증빙으로 검수", text: "‘증빙 파일로 검수’에서 파일을 올리고 ‘발주 연결’로 해당 발주를 선택한 뒤 실수령 수량을 대조하세요." },
    ],
  },
  shelf: {
    label: "서가 점검 흐름 보기",
    start: "새 점검 시작 또는 저장된 점검 열기",
    check: "현재 서가 위치를 입력하고 도서 QR 또는 선택한 복본의 실물 바코드를 스캔하세요.",
    question: "이번 회차에 이 복본을 처음 확인했나요?",
    accepted: {
      title: "실제 확인 위치 기록",
      text: "장부와 실제 위치가 다르면 ‘위치 불일치’로 남습니다. 해당 도서를 열어 메모를 남기고 필요하면 보관 위치를 수정하세요.",
    },
    exception: {
      title: "기존 확인 위치 재확인",
      text: "같은 복본을 다시 스캔하면 기존 확인 위치를 표시합니다. 점검 건수는 복본별 한 건입니다. 결과를 받지 못했다면 ‘같은 요청 다시 보내기’를 사용하세요.",
    },
    reminders: [
      { title: "같은 ISBN을 쓰는 복본", text: "앞 도서의 바코드를 치우고 현재 실물의 도서 번호를 대조하세요. 다른 실물임을 확인한 경우에만 공용 바코드 확인창에서 ‘실물 확인 저장’을 누르세요." },
      { title: "조사 시작 시 대여 중", text: "연속 점검에서 제외됩니다. 책이 돌아온 경우 결과에서 해당 도서를 직접 열어 실물을 확인하세요. 돌아오지 않았다면 미확인 상태로 남습니다." },
    ],
  },
} as const;

export function FieldWorkflowGuide({ guide }: { guide: keyof typeof guides }) {
  const { label, start, check, question, accepted, exception, reminders } = guides[guide];
  const branches = [{ label: "예", ...accepted }, { label: "아니요", ...exception }];
  return <details className="field-workflow-guide">
    <summary>{label}</summary>
    <div className="field-workflow-guide-body">
      <ol className="field-workflow-path" role="list" aria-label="작업 순서">
        <li className="field-workflow-start">{start}</li>
        <li className="field-workflow-step">{check}</li>
        <li className="field-workflow-decision"><span aria-hidden="true" /> <strong>{question}</strong></li>
        <li className="field-workflow-branch-step">
          <ul className="field-workflow-branches" role="list" aria-label="판단에 따른 처리">
            {branches.map(branch => <li key={branch.label}>
              <small>{branch.label}</small><strong>{branch.title}</strong><p>{branch.text}</p>
            </li>)}
          </ul>
        </li>
      </ol>
      <dl className="field-workflow-reminders">
        {reminders.map(item => <div key={item.title}><dt>{item.title}</dt><dd>{item.text}</dd></div>)}
      </dl>
    </div>
  </details>;
}
