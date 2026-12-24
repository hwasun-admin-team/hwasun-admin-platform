import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { TodayPanelHeading } from "./today-panel-heading";
import { agendaLookup, lookupLabels, timelineEntry, type AgendaLookup, type AgendaEntry } from "./today-agenda";
import { completedQuery, completedResults } from "./today-completed-query";
import { TodayAnalysis, planQuestions, type AnalysisContext } from "./today-analysis";
import { analysisIntent, type AnalysisIntent } from "./today-analysis-intent";
import { assistantSelection, refineSelection, interpretToday, type AssistantDraft, type AssistantIntent } from "./today-assistant-intent";
import { searchAssistantMaterials, searchAssistantTasks, verifyAssistantMaterial } from "./today-assistant-search";
import type { WorkflowMaterialItem, createStaffWorkflowFilesApi } from "./staff-workflow-files-api";
import type { WorkflowDotPlan } from "./staff-workflow-dot-plans-api";
import type { TodayTimelineRow } from "./today-timeline-model";
import { defaultDutyTimes, structureLimits, type SharedDuty } from "./shared-staff-duty-api";

export type AssistantBridge = {
  read:AnalysisContext["read"];
  files: Pick<ReturnType<typeof createStaffWorkflowFilesApi>, "searchMaterials" | "listMapFiles">;
  active: () => boolean;
  canCreate: boolean;
  review: (draft: AssistantDraft, material?: WorkflowMaterialItem) => boolean;
};

type Props = AssistantBridge & {
  pending: AgendaEntry[]; inboxPartial:boolean; lateState:"disabled"|"loading"|"partial"|"ready";
  analysis: Omit<AnalysisContext,"read">; planIntent:number; visible: boolean; back: () => void; today: string; actorId: string;
  tasks: readonly SharedDuty[]; plans: readonly WorkflowDotPlan[]; rows: TodayTimelineRow[];
  next?: TodayTimelineRow; locked: boolean; partial: boolean; revision: number; pinned: boolean;
};
type Preview = { draft: AssistantDraft; material?: WorkflowMaterialItem };
type Completed={kind:"history";query:NonNullable<ReturnType<typeof completedQuery>>};
type Result = AnalysisIntent | AgendaLookup | Completed | Exclude<AssistantIntent, { kind: "draft" }> | { kind: "preview" } | { kind: "replace"; next: Preview };
type Turn = { question: string; summary: string };
type Page = Awaited<ReturnType<typeof searchAssistantMaterials>>;
type Search = Extract<AssistantIntent, { kind: "search" }>;
const typeLabel = (shape: AssistantDraft["shape"]) => shape === "bar" ? "띠 업무" : "점 업무";
const examples = ["남은 업무", "기한 지난 업무", "오늘 마감인 협조", "지난달 완료한 업무", ...planQuestions, "기존 업무 찾아줘", "지난달 자료 찾아줘", "내일 오후 2시 서류 확인 점 업무 등록"];
const historyLabels={day:"오늘 완료한 업무",week:"이번 주 완료한 업무",month:"이번 달 완료한 업무",previousMonth:"지난달 완료한 업무"};
const agendaLabels = { all: "오늘 일정", pending: "남은 업무", done: "완료한 업무", next: "다음 일정" };

export function AssistantIcon() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
    <path d="M10 3c1.1 6.6 2.4 8 9 9-6.6 1-7.9 2.4-9 9-1-6.6-2.4-8-9-9 6.6-1 8-2.4 9-9Z M19 1l1 3 3 1-3 1-1 3-1-3-3-1 3-1Z"/>
  </svg>;
}

function MaterialResults({ today, files, active, query, choose, hasDraft, displayed }: Pick<Props,"files"|"active"|"today"> & {
  query: string; choose: (item: WorkflowMaterialItem) => void; hasDraft: boolean; displayed: {current: Page | undefined};
}) {
  const [offset, setOffset] = useState(0);
  const [reload, setReload] = useState(0);
  const [page, setPage] = useState<Page>();
  const [failed, setFailed] = useState(false);
  useLayoutEffect(() => {
    displayed.current = page;
    return () => { displayed.current = undefined; };
  }, [displayed, page]);
  useEffect(() => {
    let current = true;
    const valid = () => current && active();
    setFailed(false);
    setPage(undefined);
    if (valid()) void searchAssistantMaterials(files, query, today, offset, valid)
      .then(data => { if (valid()) setPage(data); else if (current) setFailed(true); })
      .catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [files, active, query, today, offset, reload]);

  if (failed) return <div role="alert">자료를 불러오지 못했어요. 접근 권한과 연결을 확인해 주세요.
    <button type="button" onClick={() => setReload(n => n+1)}>다시 시도</button></div>;
  if (!page) return <p role="status">제출 자료를 찾고 있어요.</p>;
  return <>
    <p role="status">{page.items.length ? "원본 한 개를 누르거나 ‘1번’처럼 입력해 주세요." :
      page.nextOffset !== null ? "이 구간에 일치하는 자료가 없어요." : "조건에 맞는 자료가 없어요. 기간이나 검색어를 바꿔 보세요."}</p>
    {page.items.map((item, index) => <button type="button" key={item.file.caseId + "/" + item.file.id} className="ta-option" onClick={() => choose(item)}>
      <strong>{index+1}. {item.file.name}</strong>
      <small>{item.originalCaseTitle || item.caseTitle} · {new Date(item.file.uploadedAt).toLocaleDateString("ko-KR", { timeZone:"Asia/Seoul" })}</small>
      <b>{hasDraft ? "초안에 연결" : "이 자료로 새 초안"} ›</b>
    </button>)}
    <div className="ta-choices">
      {offset > 0 && <button type="button" onClick={() => setOffset(0)}>처음부터</button>}
      {page.nextOffset !== null && <button type="button" onClick={() => setOffset(page.nextOffset!)}>다음 자료</button>}
    </div>
  </>;
}

export function TodayAssistant(props: Props) {
  const { today, actorId, rows, next, tasks, plans, files, active, visible, revision } = props;
  const [input, setInput] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [result, setResult] = useState<Result>();
  const [preview, setPreview] = useState<Preview>();
  const [limit, setLimit] = useState(6);
  const [checking, setChecking] = useState(false);
  const [warning, setWarning] = useState("");
  const composer = useRef<HTMLInputElement>(null);
  const reply = useRef<HTMLDivElement>(null);
  const generation = useRef(0);
  const latest = useRef(props);
  const displayed = useRef<Page | undefined>(undefined);
  useLayoutEffect(() => { latest.current = props; });
  useLayoutEffect(() => () => { ++generation.current; }, []);
  useEffect(() => {
    if (visible) composer.current?.focus({ preventScroll: true });
  }, [visible]);
  useLayoutEffect(() => {
    if (visible && result) reply.current?.scrollIntoView({ block: "start" });
  }, [result, visible]);

  const lastPlan=useRef(0);
  useEffect(()=>{
    if(visible && props.planIntent!==lastPlan.current && !checking){
      lastPlan.current=props.planIntent;
      respond(planQuestions[0],{kind:"analysis",focus:"priority",terms:[]});
    }
  },[visible,props.planIntent,checking]);
  function respond(question: string, answer: Result, detail?: string) {
    const summary = detail ?? (answer.kind === "analysis" ? "업무 실행안" : answer.kind === "today" ? agendaLabels[answer.filter] :
      answer.kind === "lookup" ? lookupLabels[answer.filter] : answer.kind==="history" ? historyLabels[answer.query.range] :
      answer.kind === "search" ? (answer.files ? "자료 검색" : "업무 검색") :
      answer.kind === "help" ? answer.message : answer.kind === "replace" ? "초안 교체 확인" : "새 업무 초안");
    setTurns(history => [...history.slice(-5), { question, summary }]);
    setResult(answer);
    setLimit(6);
    setWarning("");
  }
  function compose(question: string, value: Preview, replace = false) {
    if (preview && replace) return respond(question, { kind:"replace", next:value });
    setPreview(value);
    const { date, shape, title } = value.draft;
    respond(question, { kind:"preview" }, [date, typeLabel(shape), title].join(" · "));
  }
  function ask(question: string) {
    if (!question || checking || !active()) return;
    const selection = search && assistantSelection(question);
    if (selection) {
      const index = selection.number - 1;
      const item = search.files ? displayed.current?.items[index] : undefined;
      const task = !search.files && index < limit ? matches[index] : undefined;
      if (item) selectMaterial(item, selection.refinement, question);
      else if (task) selectTask(task, selection.refinement, question);
      else setWarning("현재 보이는 결과에서 번호를 골라 주세요.");
      return;
    }
    const lookup=agendaLookup(question);
    if(lookup) return respond(question,lookup);
    const completed=completedQuery(question);
    if(completed) return respond(question,{kind:"history",query:completed});
    const intent = analysisIntent(question) ?? interpretToday(question, today, preview?.draft);
    if (intent.kind === "draft") {
      compose(question, { draft: intent.draft, material: intent.editing ? preview?.material : undefined }, !intent.editing);
    } else respond(question, intent);
  }
  function choose(question: string, value: Preview, replace: boolean, refinement?: string) {
    for (const text of [search?.refinement, refinement]) {
      if (!text) continue;
      const draft = refineSelection(text, today, value.draft);
      if (!draft) {
        setWarning("일정이나 업무 유형을 확인해 주세요. 검색어만으로 다시 찾은 뒤 초안을 수정할 수 있어요.");
        return;
      }
      value = { ...value, draft };
    }
    compose(question, value, replace);
  }
  function selectTask(task: (typeof matches)[number], refinement?: string, question = task.title) {
    choose(question, { draft:{ title:task.title, shape:task.shape, date:today } }, true, refinement);
  }
  function selectMaterial(item: WorkflowMaterialItem, refinement?: string, question = item.file.name) {
    const draft = preview?.draft ?? { title: item.dotTitle || item.originalCaseTitle || item.caseTitle || item.file.name,
      date: today, shape:"dot" };
    choose(question, { draft, material: item }, !!preview?.material, refinement);
  }
  async function review(value: Preview) {
    if (checking || props.locked || !active() || !props.canCreate) return;
    const ticket = ++generation.current;
    const valid = () => ticket === generation.current && active();
    setWarning("");
    setChecking(true);
    try {
      if (value.material && !await verifyAssistantMaterial(files, value.material, valid)) {
        if (valid()) setWarning("원본이 변경되었거나 접근할 수 없어요. 자료를 다시 고르거나 연결을 빼 주세요.");
        return;
      }
      if (!valid()) return;
      const current = latest.current;
      if (!current.visible || current.locked || !current.canCreate || !current.review(value.draft, value.material))
        setWarning("열려 있는 편집 화면이나 새로고침을 마친 뒤 다시 시도해 주세요.");
    } catch {
      if (valid()) setWarning("원본을 확인하지 못했어요. 초안은 그대로 두었어요. 다시 시도해 주세요.");
    } finally {
      if (ticket === generation.current) setChecking(false);
    }
  }

  const search = result?.kind === "search" ? result : undefined;
  const matches = useMemo(() => search && !search.files
    ? searchAssistantTasks(tasks, plans, search.query, today, actorId) : [], [tasks, plans, search, today, actorId]);
  function results(request: Search) {
    const { files: showFiles, query } = request;
    return <>
      <div className="ta-choices" role="group" aria-label="찾을 대상">
        {["기존 업무","제출 자료"].map((name, i) => <button key={name} type="button" aria-pressed={!!i === showFiles}
          onClick={() => respond(name, { ...request, files:!!i })}>{name}</button>)}
      </div>
      {query && <small>검색어 · {query}</small>}
      {warning && <p role="alert">{warning}</p>}
      {showFiles ? visible && <MaterialResults key={JSON.stringify([query,today,revision])} today={today} files={files} active={active}
        query={query} displayed={displayed} choose={selectMaterial} hasDraft={!!preview}/> : <>
        <p role="status">{matches.length ? matches.length + "건 · 제목을 누르면 원본이 열립니다. ‘새 초안’을 누르거나 ‘1번’처럼 입력하면 제목과 유형을 가져옵니다." : "일치하는 업무가 없어요. 기간이나 검색어를 바꿔 보세요."}</p>
        {matches.slice(0,limit).map((item,index) => <div className="ta-source" key={item.key}>
          <a href={item.href} target="_blank" rel="noopener noreferrer" aria-label={item.title+" 원본 보기 (새 창)"}>
            <span>{index+1}. {item.title}
              <small>{[item.parentTitle, item.date || "날짜 미정", typeLabel(item.shape)].filter(Boolean).join(" · ")}</small>
            </span><b>원본 보기</b>
          </a>
          <button type="button" aria-label={item.title+" 새 초안으로"} onClick={() => selectTask(item)}>새 초안</button>
        </div>)}
        {limit < matches.length && <button type="button" onClick={() => setLimit(limit+6)}>업무 더 보기</button>}
      </>}
    </>;
  }
  function agenda(request:Extract<Result,{kind:"today"|"lookup"|"history"}>) {
    const late=request.kind==="lookup"&&request.filter==="overdue";
    if(late&&props.lateState==="disabled") return <p role="status">‘오늘의 업무 설정’에서 기한 지난 업무를 켜면 같은 목록을 볼 수 있습니다.</p>;
    if(late&&props.lateState==="loading") return <p role="status">기한 지난 업무를 확인하고 있어요.</p>;
    const incomplete=props.partial || (late ? props.lateState==="partial" : props.inboxPartial);
    const scope=request.kind==="history" ? request.query : request.kind==="today"&&request.filter==="done" ? {range:"day" as const,term:""} : undefined;
    const title=request.kind==="history"?historyLabels[request.query.range]:request.kind==="lookup"?lookupLabels[request.filter]:agendaLabels[request.filter];
    let entries:AgendaEntry[];
    if(scope) {
      entries=completedResults({tasks,plans,today,actorId,requests:props.analysis.requests},scope)
        .map(row=>({key:row.key,title:row.title,href:row.href,detail:[row.date,row.time,row.context].join(" · "),label:"완료",done:true}));
    } else if(late) {
      entries=props.analysis.late.map(row=>({key:row.key,title:row.title,href:row.href,
        label:row.joint?"공동 담당":"기한 경과",detail:[row.dueOn+" 마감",row.context].filter(Boolean).join(" · ")}));
    } else if(request.kind==="lookup") {
      entries=props.pending.filter(row=>(request.filter==="due"||row.cooperation) && (request.filter==="cooperation"||row.due===today));
    } else if(request.kind==="today"&&request.filter==="next") {
      entries=next?[timelineEntry(next,today)]:[];
    } else if(request.kind==="today"&&request.filter==="all") {
      entries=rows.map(row=>timelineEntry(row,today)).concat(props.pending.filter(row=>row.key.startsWith("stage:")));
    } else entries=props.pending;
    return <>
      <strong role="status">{title}{scope?.term?" · "+scope.term:""} {incomplete?"확인 중":entries.length+"건"}</strong>
      {incomplete && <p role="status">일부 기록을 확인하지 못해 불러온 항목만 표시합니다. 목록에서 새로고침해 주세요.</p>}
      {late&&<small>메인과 같은 최근 13일 기준으로, 제외한 업무는 표시하지 않습니다.</small>}
      {scope&&<small>현재 조회 가능한 기록에서 실제 완료일을 한국 시간으로 확인합니다.</small>}
      {request.kind==="lookup"&&request.filter==="cooperationDue"&&<small>오늘 처리할 협조 중 마감일이 오늘로 지정된 건만 표시합니다.</small>}
      {entries.slice(0,limit).map(row => <a className="ta-agenda" href={row.href} target="_blank" rel="noopener noreferrer" key={row.key}
        aria-label={[row.title,row.detail,row.label,"원본 보기 (새 창)"].filter(Boolean).join(" · ")}>
        <span><em>{row.label}</em>{row.title}{row.detail&&<small>{row.detail}</small>}</span>
        <b>원본 보기</b>
      </a>)}
      {entries.length>limit&&<button type="button" onClick={()=>setLimit(limit+6)}>더 보기 · {entries.length-limit}건 남음</button>}
      <div className="ta-choices">{["오늘 할 일", "다음 업무", "완료한 업무","처리할 협조","기한 지난 업무"].map(q =>
        <button type="button" key={q} onClick={() => ask(q)}>{q}</button>)}</div>
    </>;
  }
  function card({draft,material}: Preview) {
    const start = draft.startTime, end = draft.endTime;
    return <div className="ta-preview">
      <div role="status" aria-atomic="true"><small>내 업무 · 비공개 · 저장 전</small><strong>{draft.title}</strong>
        <span>{draft.date} · {start || end ? [start,end].filter(Boolean).join("–") + (start && end ? "" : end ? "까지" : "부터") :
          draft.shape === "dot" ? defaultDutyTimes.startTime + "–" + defaultDutyTimes.endTime + " 기본" : "시간 없음"}</span></div>
      <div className="ta-choices" role="group" aria-label="초안 표시 방식">
        {(["bar","dot"] as const).map(shape => <button key={shape} type="button" aria-pressed={shape === draft.shape}
          onClick={() => setPreview({ draft:{ ...draft, shape }, material })}>{typeLabel(shape)}</button>)}
      </div>
      {material && <div className="ta-file"><span>참고 자료 · {material.file.name}</span>
        <button type="button" onClick={() => { setPreview({ draft }); setWarning(""); }}>연결 빼기</button></div>}
      <button type="button" className="ta-find" onClick={() => ask("자료 찾아줘")}>{material ? "다른 자료 찾기" : "참고 자료 찾기"}</button>
      <p>‘내일로 바꿔줘’, ‘제목을 서류 검토로 변경’처럼 수정할 수 있어요.</p>
      {draft.title.length > structureLimits.title ? <p role="alert">제목을 더 짧게 바꿔 주세요.</p> :
        !props.canCreate ? <p role="status">현재 계정으로 본인 업무를 등록할 수 없어요.</p> :
        <button type="button" className="ta-primary" disabled={props.locked} onClick={() => void review({draft,material})}>
          {checking ? "원본 확인 중…" : "등록 화면에서 검토"}</button>}
      <small>{props.locked ? "다른 편집이나 새로고침을 마치면 검토할 수 있어요." :
        (props.pinned ? "고정 창에서 돌아가 " : "") + "등록 화면에서 저장해야 일정에 추가됩니다."}</small>
      {warning && <p role="alert">{warning}</p>}
    </div>;
  }
  return <section className="today-assistant" hidden={!visible} aria-label="업무 도우미">
    {/* The assistant stays mounted for its draft. Only the visible panel owns a back entry. */}
    <TodayPanelHeading className="ta-header" onBack={props.back} mobileBack={visible && !props.pinned}>
      <h2><AssistantIcon/>업무 도우미</h2>
      <small>내 업무 분석</small>
    </TodayPanelHeading>
    <div className="ta-thread" tabIndex={0} role="region" aria-label="도우미 대화">
      {!turns.length && <div className="ta-start">
        <strong>어떤 업무를 확인할까요?</strong>
        <p>오늘 할 일과 마감, 완료 기록을 찾아 원본에서 이어서 처리하세요.</p>
        <div className="ta-choices">{examples.map(q => <button type="button" key={q} onClick={() => ask(q)}>{q}</button>)}</div>
        <small>업무 기록과 연결 관계를 이 창에서 분석합니다. 외부 AI로 보내지 않습니다.</small>
      </div>}
      {turns.map(({question,summary},i) => <div className="ta-turn" key={i}>
        <p>{question}</p>{i < turns.length - 1 && <small>{summary}</small>}
      </div>)}
      <div ref={reply} className="ta-reply">
        {props.partial && <p role="status">일부 점 업무를 불러오지 못했어요. 목록에서 새로고침해 주세요.</p>}
        {visible&&result?.kind==="analysis"&&<TodayAnalysis key={JSON.stringify([actorId,today,revision,result])}
          {...props.analysis} read={props.read} intent={result} ask={ask} active={active}
          today={today} actorId={actorId} rows={rows} tasks={tasks} plans={plans}/>}
        {(result?.kind === "today"||result?.kind==="lookup"||result?.kind==="history") && agenda(result)}
        {result?.kind === "search" && results(result)}
        {result?.kind === "help" && <p role="status">{result.message}</p>}
        {result?.kind === "replace" && <>
          <strong>작성 중인 초안을 바꿀까요?</strong>
          <p>{result.next.draft.title} · {result.next.draft.date} · {typeLabel(result.next.draft.shape)} · {result.next.material?.file.name || "연결 자료 없음"}</p>
          <div className="ta-choices">
            <button type="button" onClick={() => respond("기존 초안 유지",{kind:"preview"})}>기존 초안 유지</button>
            <button type="button" onClick={() => compose("초안 교체",result.next)}>교체하기</button>
          </div>
        </>}
        {result?.kind === "preview" && preview && <fieldset disabled={checking}>{card(preview)}</fieldset>}
      </div>
    </div>
    {preview && result?.kind !== "preview" && <button type="button" className="ta-return"
      onClick={() => respond("작성 중인 초안 보기",{kind:"preview"})}>작성 중인 초안 보기 ›</button>}
    <form className="ta-compose" onSubmit={e => { e.preventDefault(); ask(input.trim()); setInput(""); composer.current?.focus(); }}>
      <input ref={composer} value={input} autoComplete="off" maxLength={400} aria-label="도우미에게 입력"
        placeholder={preview ? "예) 내일로 바꿔줘" : "예) 출석부 자료 찾아줘"} onChange={e => setInput(e.target.value)}
        onKeyDown={e => { if (e.nativeEvent.isComposing && e.key === "Enter") e.preventDefault(); }}/>
      <button className="ta-primary" type="submit" disabled={checking || !input.trim()}>보내기</button>
    </form>
  </section>;
}
