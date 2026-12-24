import { createContext, useContext, useId, useLayoutEffect, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import "./calendar-panel-help.css";

const help = {
  shared: {
    title: "공유 업무",
    icon: "👥",
    lead: "팀 공유는 진행 상황을 함께 보는 설정입니다. 공동 담당은 일을 나눠 맡는 역할이고, 업무 전체는 대표 담당자가 완료합니다.",
    example: "받은 업무는 일정 미정, 진행 중, 예정 순입니다. 완료한 업무는 내역에서, 기한이 지난 업무는 ‘기한 지난 업무’에서 확인하세요.",
  },
  cooperation: {
    title: "협조함",
    icon: "💬",
    lead: "자료 요청에는 답변을 제출하고 요청자가 확인하면 완료됩니다. 배정된 점 업무는 자료를 내고도 직접 완료해야 합니다. 협조가 끝나도 상위 업무는 별도로 관리합니다.",
    example: "공동 담당자도 점 업무를 따로 요청받으면 해당 요청이 협조함에 표시됩니다.",
  },
};
type Panel = keyof typeof help;
type Example = { title?: string; schedule?: string; action: string };
type Examples = Partial<Record<Panel, Example>>;
const ExamplesContext = createContext<{ examples: Examples; publish: Dispatch<SetStateAction<Examples>> } | null>(null);

// The compact summary is rendered through a portal. Share only the visible
// row's label and guidance within this sidebar, never the underlying record.
export function CalendarHelpScope({ children }: { children: ReactNode }) {
  const [examples, publish] = useState<Examples>({});
  return <ExamplesContext.Provider value={{ examples, publish }}>{children}</ExamplesContext.Provider>;
}

export function CalendarPanelHelp({ panel, example }: { panel: Panel; example: Example }) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const scope = useContext(ExamplesContext);
  const publish = scope?.publish;
  const { title, schedule, action } = example;
  useLayoutEffect(() => {
    publish?.(values => ({ ...values, [panel]: { title, schedule, action } }));
    return () => publish?.(values => ({ ...values, [panel]: undefined }));
  }, [publish, panel, title, schedule, action]);
  const order: Panel[] = [panel, panel === "shared" ? "cooperation" : "shared"];
  const label = "도움말 · " + help[panel].title;
  return <>
    <button type="button" ref={trigger} className="calendar-panel-help" data-panel={panel}
      aria-label={label} title={label} aria-haspopup="dialog" onClick={() => {
        setOpen(true);
        dialog.current?.showModal();
        dialog.current?.scrollTo(0, 0);
      }}>
      <span aria-hidden="true">?</span>
    </button>
    <dialog ref={dialog} className="calendar-panel-guide" aria-labelledby={id}
      onKeyDown={event => { if (event.key === "Escape") event.stopPropagation(); }}
      onClose={() => { setOpen(false); trigger.current?.focus({ preventScroll: true }); }}>
      <header>
        <h2 id={id}>{panel === "shared" ? "공유 업무와 협조함" : "협조함과 공유 업무"}</h2>
        <button type="button" aria-label="도움말 닫기" onClick={() => dialog.current?.close()}>×</button>
      </header>
      {open && <p className="calendar-guide-note">같은 업무가 두 곳에 보일 수 있습니다. 아래 예시는 사용법을 설명하며 새 업무를 지시하지 않습니다.</p>}
      {open && order.map(key => {
        const row = key === panel ? example : scope?.examples[key];
        return <section key={key} data-current={key === panel ? key : undefined}>
          <h3><span aria-hidden="true">{help[key].icon}</span> {help[key].title}</h3>
          <p>{help[key].lead}</p>
          {key === "cooperation" && panel === "cooperation" && <div className="calendar-count-guide">
            <strong>건수는 어떻게 세나요?</strong>
            <p>이 기관에서 내 계정으로 주고받은 전체 기간의 요청을 수신자별로 한 번씩 셉니다. 보낸 점 업무는 상위 업무의 대표 담당자 기준입니다. 달력의 날짜나 보기 범위는 영향을 주지 않습니다.</p>
            <p>‘처리 필요’는 받은 요청과 보낸 요청 중 내가 처리할 건의 합계입니다. 읽기만 해서는 줄지 않습니다. 매일 반복은 해당 날짜부터 표시하고 완료와 배정 취소도 하루씩 처리합니다.</p>
            <p>요청 옆 필터에서 ‘완료’를 누르면 최근에 완료한 순서로 볼 수 있습니다. 오늘은 한국 시각으로, 이전 건은 날짜로 표시됩니다.</p>
            <p>‘완료’에는 처리가 끝난 협조만, ‘전체’에는 확인 대기와 열람 전용도 포함합니다. 배정 취소는 제외하며 별도 반려 상태는 없습니다. 답변을 회수하면 다시 답변할 차례입니다.</p>
          </div>}
          <div className="calendar-panel-example">
            <b>{row?.title ? "내 업무 예시" : "예시"}</b>
            {row?.schedule && <span>{row.schedule}</span>}
            {row?.title && <strong>{row.title}</strong>}
            <p>{row?.title ? row.action : help[key].example}</p>
          </div>
          {row && !row.title && <p>{row.action}</p>}
        </section>;
      })}
    </dialog>
  </>;
}
