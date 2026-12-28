import { useEffect, useState } from "react";
import type { CalendarTimelineSource } from "./shared-duty-calendar-timeline";
import { workflowStatusLabels } from "./staff-workflow-model";

type Props = { caseId: string; read: CalendarTimelineSource["read"]; active: () => boolean; actorId: string };
type Timeline = Awaited<ReturnType<Props["read"]>>;
type Stage = Timeline["stages"][number];

// A literal name match is a clue, never evidence that the file is sufficient.
function normalized(text: string) {
  return text.normalize("NFKC").toLowerCase().replace(/[\s_.()-]/gu, "");
}

function Materials({ files, hint, available }: { files: Stage["dots"][number]["files"]; hint?: string; available: boolean }) {
  const labels = hint?.split(/[,·;/]|\s+(?:및|또는)\s+/u).map(term=>term.trim()).filter(term=>normalized(term).length>=2) ?? [];
  const terms = labels.map(normalized);
  const unclear = labels.filter(term=>!files.some(file=>normalized(file.name).includes(normalized(term))));
  const matches = files.filter(file => terms.some(term => normalized(file.name).includes(term)));
  return <>
    {hint && <p><small>자료 안내</small> {hint}</p>}
    <p className="ta-evidence-files">
      <small>첨부</small>{" "}
      {!available ? "조회하지 못했습니다." : !files.length ? "확인 가능한 파일이 없습니다." :
        files.map((file, index) => <span key={file.id}>
          {index > 0 && " · "}{file.name}
          {matches.includes(file) && <b className="ta-evidence-match"> (안내 문구 포함)</b>}
        </span>)}
    </p>
    {available && unclear.length>0 && <p className="ta-plan-notice">파일명에서 확인되지 않은 항목 · {unclear.join(", ")}<br/>다른 이름이나 한 파일에 포함됐을 수 있으니 원본을 확인하세요.</p>}
  </>;
}

function nextAction(stage: Stage) {
  const dot = stage.dots.find(item => !item.done);
  const subject = [stage.title, dot?.title].filter(Boolean).join(" › ");
  if (stage.status === "waiting") return subject + "에서 담당자의 회신과 받은 자료를 확인하세요.";
  if (dot?.linked) return subject + "에 연결된 업무의 진행 상황을 확인하세요.";
  if (dot?.evidenceHint?.trim()) return subject + "의 자료 안내와 준비한 자료를 대조하세요.";
  if (dot) return subject + "부터 처리한 뒤 완료 여부를 확인하세요.";
  return subject + "의 처리 결과와 현재 단계 상태가 일치하는지 확인하세요.";
}

function EvidenceRead({ caseId, read, active, actorId }: Props) {
  const [attempt, retry] = useState(0);
  const [result, setResult] = useState<{ read: Props["read"]; attempt: number; timeline?: Timeline }>();
  useEffect(() => {
    let current = true;
    async function load() {
      if (!actorId || !caseId || !active()) return;
      try {
        const timeline = await read(caseId);
        if (current && active()) setResult({ read, attempt, timeline });
      } catch {
        if (current && active()) setResult({ read, attempt });
      }
    }
    void load();
    return () => { current = false; };
  }, [actorId, caseId, active, read, attempt]);

  if (!actorId || !caseId || !active()) return <p role="alert">현재 계정으로 자료를 확인할 수 없습니다.</p>;
  if (result?.read !== read || result.attempt !== attempt) return <p role="status">단계와 첨부 목록을 확인하고 있습니다.</p>;
  const reload = <button type="button" onClick={() => retry(n => n + 1)}>다시 조회</button>;
  const { timeline } = result;
  if (!timeline) return <p role="alert">진행 단계를 불러오지 못했습니다. 권한과 연결을 확인하세요. {reload}</p>;
  const { stages, filesAvailable, linksAvailable } = timeline;
  const next = stages.find(step => step.status === "pending" || step.status === "active" || step.status === "waiting");
  return <>
    {next && timeline.current && <p className="ta-evidence-next"><b>다음 행동</b> {nextAction(next)}</p>}
    {(!filesAvailable || !linksAvailable) && <p role="alert">
      {!filesAvailable && "첨부 목록을 확인하지 못했습니다. "}{!linksAvailable && "연결 업무를 확인하지 못했습니다. "}{reload}
    </p>}
    {stages.length === 0 ? <p>표시할 진행 단계가 없습니다.</p> :
      <small>열람 가능한 파일명만 대조합니다. 제출 내용과 충족 여부는 원본에서 확인하세요.</small>}
    {stages.map(stage => <section className="ta-evidence-stage" key={stage.key}>
      <strong>{stage.title} · {workflowStatusLabels[stage.status]}</strong>
      {(stage.files.length > 0 || !stage.dots.length) && <Materials files={stage.files} available={filesAvailable}/>}
      {stage.dots.map(dot => <div key={dot.key} className="ta-evidence-dot">
        <b>{dot.linked ? "연결 업무" : "점 업무"} · {dot.title} · {dot.done ? "완료" :
          stage.status === "skipped" || stage.status === "not_applicable" ? "이번 회차 제외" : "미완료"}</b>
        {dot.materialPending ? <p className="ta-plan-notice">자료 등록 필요 · {dot.materialCaption || "점 업무에 새 파일을 등록하세요."}</p>
          : dot.materialCaption && <p className="ta-plan-notice">{dot.materialCaption}</p>}
        <Materials files={dot.files} hint={dot.evidenceHint?.trim()} available={dot.linked ? linksAvailable : filesAvailable}/>
      </div>)}
    </section>)}
  </>;
}

export function TodayEvidence(props: Props) {
  const [open, setOpen] = useState(false);
  return <details className="ta-evidence" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>단계별 자료 대조</summary>
    {open && <EvidenceRead key={props.actorId + ":" + props.caseId} {...props}/>}
  </details>;
}
