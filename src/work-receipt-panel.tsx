import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { WorkflowActionIcon } from "./workflow-action-button";
import "./work-receipt-panel.css";

const decisions = {
  start: "지금 할래요", working: "이미 진행 중",
  planning: "일정 계획 중", priority: "우선순위 조율 중", hold: "보류",
};
type Decision = keyof typeof decisions;
export type WorkReceiptAction = "seen" | "3h" | "tomorrow" | Decision;
export type WorkReceiptPanelProps = {
  title: string; identity?: string; openChoiceKey?: string | number | null;
  kind?: "dot" | "stage" | "shared" | "offer"; canDefer?: boolean;
  revision?: number; decidedAt?: string | null; dueDate?: string | null; dueAt?: string | null;
  parentTitle?: string; parentPeriod?: string; period?: string; stage?: string; scope?: string;
  requester?: string; assignee?: string;
  seenAt?: string | null; decision?: string | null; remindAt?: string | null;
  disabled?: boolean; compact?: boolean; readOnly?: boolean; done?: boolean;
  inlineChoice?: boolean; notificationChoice?: boolean;
  difficultyAt?: string | null;
  onDifficulty?: () => void;
  onQuestion?: () => void;
  questionBlocked?: string;
  onOpenDot?: (action: "question" | "schedule" | "transfer") => void;
  doneLabel?: string;
  onRespond?: (action: WorkReceiptAction, revisitAt?: string) => Promise<void>;
  onNudge?: () => Promise<void>;
  onExtend?: () => void;
  onHandoff?: () => void;
};
type Revisit = "planning" | "priority";
type Page = "timing" | "choice" | "nudge" | Revisit;
const needsTime = (value?: string | null): value is Revisit => value === "planning" || value === "priority";
const modes = [
  { id: "active", label: "진행", icon: "checklist" },
  { id: "thinking", label: "고민 중", icon: "clock" },
  { id: "blocked", label: "어려움", icon: "alert" },
] as const;
type Mode = typeof modes[number]["id"];
const modeFor = (value: string | null | undefined): Mode =>
  value === "hold" || value === "question" || value === "extend" || value === "transfer" ? "blocked" :
    value === "planning" || value === "priority" ? "thinking" : "active";
const known = (key?: string | null): key is Decision => !!key && Object.hasOwn(decisions, key);
const formatTime = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
const stamp = (v: string) => Number.isFinite(Date.parse(v)) ? formatTime.format(new Date(v)) : v;

function WorkScope(p: WorkReceiptPanelProps) {
  const facts = [
    ["전체 업무", p.parentTitle], ["전체 기간", p.parentPeriod], ["진행 단계", p.stage],
    ["맡은 업무", p.title], ["처리 범위", p.scope], ["해당 일정", p.period],
    ["요청자", p.requester], ["담당자", p.assignee],
  ].filter(([, value]) => !!value);
  if (facts.length < 2) return null;
  return <details className="wr-scope">
    <summary><WorkflowActionIcon icon="map" />업무 범위</summary>
    <dl>{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
  </details>;
}

type Item = {
  id: Decision | "question" | "extend" | "handoff";
  label: string;
  icon: "progress" | "calendar" | "share" | "check" | "settings" | "clock" | "alert" | "help";
};
function choices(mode: Mode, p: WorkReceiptPanelProps): Item[] {
  if (mode === "active") return [
    { id: "start", label: decisions.start, icon: "check" },
    { id: "working", label: decisions.working, icon: "progress" },
  ];
  if (mode === "thinking") return [
    { id: "planning", label: decisions.planning, icon: "calendar" },
    { id: "priority", label: decisions.priority, icon: "settings" },
  ];
  const items: Item[] = [{ id: "question", label: p.decision === "question" ? "재질문" : "질문 하기", icon: "help" }];
  if (p.onExtend) items.push({ id: "extend", label: p.kind === "dot" ? "일정 연장" : "일정 변경", icon: "calendar" });
  if (p.onHandoff) items.push({ id: "handoff", label: p.kind === "dot" ? "인계 요청" : "업무 인계", icon: "share" });
  return items;
}

// All modes keep the same control positions. Only the outer choices change.
function point(angle: number, radius: number) {
  const rad = angle * Math.PI / 180;
  return [280 + radius * Math.sin(rad), 278 - radius * Math.cos(rad)];
}
function sector(index: number, count: number, inner: boolean) {
  const a = -89 + index * 180 / count;
  const b = -91 + (index + 1) * 180 / count;
  const [r, R] = inner ? [70, 168] : [175, 270];
  const [x, y] = point((a + b) / 2, inner ? 119 : count === 2 ? 219 : 223);
  const path = `M${point(a, R)}A${R} ${R} 0 0 1 ${point(b, R)}L${point(b, r)}A${r} ${r} 0 0 0 ${point(a, r)}Z`;
  return { x, y, path };
}

function fanKeys(event: KeyboardEvent<SVGSVGElement>) {
  const target = (event.target as SVGElement).closest<SVGGElement>("[role=button]");
  if (!target) return;
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    if (!event.repeat) target.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  } else if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
    event.preventDefault();
    const items = Array.from(event.currentTarget.querySelectorAll<SVGGElement>('[tabindex="0"]'));
    const step = event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1;
    items[(items.indexOf(target) + step + items.length) % items.length]?.focus();
  }
}

type PickerProps = {
  data: WorkReceiptPanelProps; disabled: boolean; onSelect: (item: Item) => void; onSeen: () => void;
  inline?: boolean; pickerId?: string;
};
function ResponsePicker({ data, disabled, onSelect, onSeen, inline, pickerId }: PickerProps) {
  const [mode, setMode] = useState<Mode>(() => data.difficultyAt ? "blocked" : modeFor(data.decision));
  const [list, setList] = useState(false);
  const [picked, setPicked] = useState(false);
  const started = useRef(false);
  const items = choices(mode, data);
  const confirmed = !!data.seenAt || !!data.decision;
  const notification = !!data.notificationChoice;
  const blocked = mode === "blocked";
  const guide = notification && !disabled ? picked ? "outer" : "inner" : undefined;
  const questionBlocked = data.questionBlocked || (!data.onQuestion && !data.onOpenDot ? "요청자를 확인할 수 없어 질문을 보낼 수 없습니다." : "");
  const unavailable = (item: Item) => disabled || (item.id === "question" && !!questionBlocked);
  function beginDifficulty() {
    // Keep an existing reminder, but allow another attempt after it has fired.
    if (data.difficultyAt && Date.parse(data.difficultyAt) > Date.now()) return;
    if (!started.current && !disabled) {
      started.current = true;
      data.onDifficulty?.();
    }
  }
  function selectMode(next: Mode) {
    if (disabled) return;
    if (next === "blocked") beginDifficulty();
    setPicked(true);
    setMode(next);
  }
  function selectItem(item: Item) {
    if (unavailable(item)) return;
    // A previous question or a legacy hold may have opened the picker in this mode.
    if (blocked) beginDifficulty();
    onSelect(item);
  }
  const hint = blocked
    ? questionBlocked || (data.onQuestion ? "어려운 점을 적고 보내면 요청자에게 전달됩니다." : "업무 상세에서 요청자에게 질문할 수 있어요.")
    : mode === "thinking" ? "언제 다시 확인할지 정한 뒤 응답을 보내세요."
    : confirmed ? "선택한 답을 바로 전달합니다. 완료 전까지 다시 바꿀 수 있어요."
    : inline ? "‘봤어요’로 확인만 먼저 알려도 괜찮아요." : "‘봤어요’는 확인만 전합니다. 바로 답하면 확인도 함께 기록됩니다.";

  return <div id={pickerId} className="wr-picker" data-mode={mode} data-layout={list ? "list" : "fan"}>
    {!notification && <div className="wr-guide">
      {inline && <h4>어떻게 답할까요?</h4>}
      <div className="wr-switch" role="group" aria-label="응답 방식">
        <button type="button" aria-pressed={!list} onClick={() => setList(false)}>부채꼴</button>
        <button type="button" aria-pressed={list} onClick={() => setList(true)}>목록</button>
      </div>
      <p>{list ? "종류를 고르고 답할 내용을 선택하세요." : "안쪽에서 종류를 고르고 바깥쪽에서 답하세요."}</p>
    </div>}
    {list ? <div className="wr-list">
      <div className="wr-modes" role="group" aria-label="응답 종류">
        {modes.map(m => <button key={m.id} type="button" aria-pressed={mode === m.id} data-mode={m.id}
          disabled={disabled} onClick={() => selectMode(m.id)}>{m.label}</button>)}
      </div>
      <div className="wr-leaves" role="group" aria-label="응답 선택">
        {items.map(item => <button key={item.id} type="button" disabled={unavailable(item)}
          aria-haspopup={mode !== "active" ? "dialog" : undefined}
          aria-pressed={data.decision === item.id} onClick={() => selectItem(item)}>
          <WorkflowActionIcon icon={item.icon} />{item.label}
        </button>)}
      </div>
      {!confirmed && <button className="wr-receive" type="button" disabled={disabled} onClick={onSeen}>봤어요</button>}
    </div> : <svg className="wr-fan" viewBox="0 0 560 346" role="group" aria-label="2단 부채꼴로 답하기" data-guide={guide} onKeyDown={fanKeys}>
      <desc>안쪽에서 종류를 고른 뒤 바깥쪽에서 답하세요. 방향키로 이동하고 Enter로 선택할 수 있어요.</desc>
      {modes.map((m, i) => {
        const { path, x, y } = sector(i, modes.length, true);
        return <g key={m.id} className="wr-ring" role="button" aria-label={m.label} aria-pressed={mode === m.id}
          data-mode={m.id} tabIndex={disabled ? -1 : 0} aria-disabled={disabled} onClick={() => selectMode(m.id)}>
          <path className="wr-slice" d={path} />
          <g transform={`translate(${x - 14} ${y - 32}) scale(1.55)`}><WorkflowActionIcon icon={m.icon} /></g>
          <text x={x} y={y + 25}>{m.label}</text>
        </g>;
      })}
      {items.map((item, i) => {
        const { path, x: center, y } = sector(i, items.length, false);
        const shift = blocked && !notification ? 10 : notification && items.length === 2 && item.id !== "priority" ? 5 : 0;
        const x = center + Math.sign(center - 280) * shift;
        const split = (items.length === 2 && !blocked) || (notification && items.length > 1) ? item.label.indexOf(" ") : -1;
        return <g key={item.id} className="wr-leaf" role="button" aria-label={item.label} data-response={item.id}
          tabIndex={unavailable(item) ? -1 : 0} aria-disabled={unavailable(item)} aria-pressed={item.id === data.decision}
          aria-haspopup={mode !== "active" ? "dialog" : undefined}
          onClick={() => selectItem(item)}>
          <path className="wr-slice" d={path} />
          {split > 0 ? <text x={item.id === "priority" ? x - 9 : x} y={y - 5}>
            {item.label.slice(0, split)}<tspan x={item.id === "priority" ? x + 5 : x} dy="28">{item.label.slice(split + 1)}</tspan></text> :
            <><g transform={`translate(${x - 14} ${y - 32}) scale(1.55)`}><WorkflowActionIcon icon={item.icon} /></g>
            <text x={x} y={y + 24}>{item.label}</text></>}
        </g>;
      })}
      <g className="wr-hub" role="button" aria-label={confirmed ? "확인함" : "봤어요"}
        aria-haspopup={!confirmed ? "dialog" : undefined}
        tabIndex={confirmed || disabled ? -1 : 0} aria-disabled={confirmed || disabled}
        onClick={() => { if (!confirmed && !disabled) onSeen(); }}>
        <circle cx="280" cy="278" r="62" />
        <g transform="translate(263 242) scale(1.9)"><WorkflowActionIcon icon={confirmed ? "check" : "help"} /></g>
        <text x="280" y="305">{confirmed ? "확인함" : "봤어요"}</text>
      </g>
      {guide && <g className="wr-select-note" aria-hidden="true" transform={guide === "outer" ? "translate(0 0)" : "translate(60 0)"}>
        <path d="M63 317v-27m-10 10 10-10 10 10" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="4" />
        <text x="109" y="319">선택</text>
      </g>}
    </svg>}
    {(!notification || (blocked && (questionBlocked || (data.difficultyAt && !confirmed)))) &&
      <p className="wr-hint" aria-live="polite">{notification ? questionBlocked : hint}
        {blocked && data.difficultyAt && (!notification || !confirmed) && <span>다시 알림 {stamp(data.difficultyAt)}</span>}
      </p>}
  </div>;
}

const minute = 60_000;
const kstInput = (at: number) => new Date(at + 9 * 60 * minute).toISOString().slice(0, 16);

// A datetime-local input has no timezone. Always interpret the visible wall time as Korea time.
function RevisitEditor({ dueAt, dueDate, previous, updating, disabled, onSave }: {
  dueAt?: string | null; dueDate?: string | null; previous?: string | null; updating: boolean;
  disabled: boolean; onSave: (at: string) => void;
}) {
  const [now] = useState(() => Date.now());
  const due = Date.parse(dueAt || (dueDate ? dueDate + "T23:59:00+09:00" : ""));
  const overdue = due <= now;
  const first = Math.floor(now / minute) * minute + minute;
  const usual = now + 180 * minute;
  const suggestion = !Number.isFinite(due) ? usual : overdue ? now + 15 * minute :
    Math.max(first, Math.min(usual, due - 30 * minute > now ? due - 30 * minute : now + Math.min(15 * minute, (due - now) / 2)));
  const prior = Date.parse(previous ?? "");
  const [value, setValue] = useState(() => kstInput(prior >= first ? prior : suggestion));
  const [expired, setExpired] = useState(false);
  const options = [
    ["30분 뒤", kstInput(now + 30 * minute)], ["3시간 뒤", kstInput(usual)],
    ["내일 오전 9시", kstInput(now + 1440 * minute).slice(0, 10) + "T09:00"],
  ];
  const selected = Date.parse(value + "+09:00");
  const max = "2200-12-31T23:59";
  const invalid = !Number.isFinite(selected) || value > max || selected < first || expired;
  const noteId = useId();
  function choose(next: string) {
    setExpired(false);
    setValue(next);
  }
  return <form className="wr-revisit" noValidate onSubmit={event => {
    event.preventDefault();
    event.stopPropagation();
    if (disabled || invalid) return;
    if (selected <= Date.now()) { setExpired(true); return; }
    onSave(new Date(selected).toISOString());
  }}>
    <div className="wr-presets" role="group" aria-label="다시 알림 시각">
      {options.map(([label, at]) => <button type="button" key={label} aria-pressed={value === at}
        disabled={disabled} onClick={() => choose(at)}>{label}</button>)}
    </div>
    <label>직접 입력 · 한국 시간
      <input type="datetime-local" required disabled={disabled} min={kstInput(first)} max={max}
        aria-invalid={invalid} aria-describedby={noteId} value={value} onChange={event => choose(event.target.value)} />
    </label>
    <p id={noteId} className={invalid ? "wr-error" : ""} aria-live="polite">
      {invalid ? value > max ? "2200년까지 선택할 수 있어요." : "현재 시각보다 늦은 시간을 선택해 주세요."
        : overdue ? "마감이 지났어요. 다시 확인할 시간을 정해도 마감은 그대로예요."
        : selected >= due ? "마감 이후예요. 마감 알림은 따로 받습니다."
        : suggestion < usual && value === kstInput(suggestion) ? "마감 전에 확인할 수 있게 시간을 앞당겼어요."
        : stamp(new Date(selected).toISOString()) + "에 다시 알려 드립니다."}
    </p>
    <button type="submit" className="wr-strong" disabled={disabled || invalid}>
      <WorkflowActionIcon icon="bellOn"/>{updating ? "변경 저장" : "응답 보내기"}
    </button>
  </form>;
}

function ResponseDialog({ title, busy, onClose, children, owner }: {
  title: string; busy: boolean; onClose: () => void; children: React.ReactNode; owner: Document;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    const node = ref.current!;
    node.showModal();
    return () => { if (node.open) node.close(); };
  }, []);
  useLayoutEffect(() => { heading.current?.focus(); }, [title]);
  return createPortal(<dialog ref={ref} aria-labelledby={id} className="wr-dialog"
    onKeyDown={event => { if (event.key === "Escape") event.stopPropagation(); }}
    onClick={event => event.stopPropagation()}
    onPointerDown={event => event.stopPropagation()}
    onCancel={event => { event.stopPropagation(); event.preventDefault(); if (!busy) onClose(); }}>
    <div className="wr-top">
      <h2 id={id} ref={heading} tabIndex={-1}>{title}</h2>
      <button type="button" aria-label="응답창 닫기" disabled={busy} onClick={onClose}><WorkflowActionIcon icon="close" /></button>
    </div>
    <div className="wr-content">{children}</div>
  </dialog>, owner.body);
}

export function WorkReceiptPanel(p: WorkReceiptPanelProps) {
  // A date or role change must also retire a still-open modal and its pending continuation.
  return <Receipt key={p.identity ?? JSON.stringify([p.title, p.period, p.assignee, p.requester, p.readOnly])} {...p} />;
}

function Receipt(p: WorkReceiptPanelProps) {
  const [page, setPage] = useState<Page>();
  const pickerId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const pending = useRef(false);
  const justSeen = useRef(false);
  const mounted = useRef(false);
  const controls = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  const openedFor = useRef<string | number | null>(null);
  const [snapshot, setSnapshot] = useState("");
  // A private difficulty reminder takes the place of remindAt without changing the response revision.
  const version = JSON.stringify([p.revision, p.seenAt, p.decision, p.done, p.dueDate, p.dueAt, p.readOnly, p.assignee, p.period, p.stage]);
  const stale = !busy && !!page && version !== snapshot;
  const adjustment = p.decision === "question" ? "질문 보냄" :
    p.decision === "extend" ? (p.kind === "dot" ? "일정 연장 요청" : "일정 변경 제안") :
    p.decision === "transfer" ? (p.kind === "dot" ? "인계 요청" : "인계 제안") : "";
  const decided = known(p.decision) || !!adjustment;
  const received = !!p.seenAt || decided;
  const respond = !!p.onRespond && !p.readOnly && !p.done && p.kind !== "offer";
  const nudge = !received && !p.done && !!p.onNudge && p.kind !== "offer";
  const disabled = !!p.disabled || busy;
  const notification = !!p.notificationChoice && p.kind !== "offer";
  const inline = (p.kind === "dot" && !!p.inlineChoice) || (notification && respond);
  const firstResponse = inline && respond && !received;
  const editing = notification && page === "choice";
  const planning = needsTime(p.decision);
  const state = p.done ? p.doneLabel ?? "완료" : known(p.decision) ? decisions[p.decision] : adjustment || (!received ? "미확인" : p.kind === "offer" ? "확인 · 수락 대기" : "확인함");

  function show(next: Page) {
    setError(""); setFeedback(""); setSnapshot(version); setPage(next);
  }
  function close() {
    setPage(undefined); setError("");
    const owner = panel.current?.ownerDocument;
    owner?.defaultView?.requestAnimationFrame(() => {
      if (mounted.current && (!owner.activeElement || owner.activeElement === owner.body || owner.activeElement.matches("dialog")))
        controls.current?.querySelector<HTMLButtonElement>("button:enabled")?.focus({ preventScroll: true });
    });
  }
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useLayoutEffect(() => {
    if (respond && !disabled && p.openChoiceKey != null && p.openChoiceKey !== openedFor.current) {
      openedFor.current = p.openChoiceKey;
      show("choice");
    }
  }, [p.openChoiceKey, respond, disabled]);
  useLayoutEffect(() => {
    if (!editing) return;
    if (stale || !respond) {
      setPage(undefined);
      setError("업무 상태가 달라졌습니다. 현재 내용을 확인해 주세요.");
      return;
    }
    panel.current?.querySelector<SVGGElement>('.wr-ring[aria-pressed=true]')?.focus();
  }, [editing, pickerId, stale, respond]);

  async function save(action: WorkReceiptAction | "nudge", revisitAt?: string) {
    if (disabled || pending.current || stale || (action === "nudge" ? !nudge : !respond)) return;
    pending.current = true;
    setBusy(true); setFeedback(""); setError("");
    try {
      if (action === "nudge") await p.onNudge!();
      else await p.onRespond!(action, revisitAt);
      if (!mounted.current) return;
      if (action === "seen") {
        justSeen.current = true;
        setPage("timing");
      } else {
        close();
        setFeedback(action === "nudge" ? "확인만 요청했습니다." : action === "3h" ? "3시간 뒤에 다시 알려 드립니다." :
          action === "tomorrow" ? "하루 뒤에 다시 알려 드립니다." : decisions[action] + " 응답을 전했습니다.");
      }
    } catch (issue) {
      if (mounted.current) setError(issue instanceof Error && issue.message ? issue.message : "응답을 저장하지 못했습니다. 다시 시도해 주세요.");
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  // The acknowledgement itself updates the receipt before the timing prompt.
  useLayoutEffect(() => {
    if (page === "timing" && justSeen.current && p.seenAt && !p.done && !decided && respond) {
      justSeen.current = false;
      setSnapshot(version);
    }
  }, [page, version, decided, p.done, respond]);
  function choose({ id }: Item) {
    if (disabled || stale) return;
    if (needsTime(id)) {
      show(id);
    } else if (id === "question") {
      setPage(undefined);
      if (p.onQuestion) p.onQuestion();
      else p.onOpenDot?.("question");
    } else if (id === "extend" || id === "handoff") {
      setPage(undefined);
      (id === "extend" ? p.onExtend : p.onHandoff)?.();
    } else void save(id);
  }
  const status = <span className="wr-state" data-mode={p.done ? "active" : adjustment ? "blocked" : decided ? modeFor(p.decision) : "thinking"}>
    <WorkflowActionIcon icon={!p.done && p.decision === "question" ? "help" : received || p.done ? "check" : "clock"} />{state}</span>;
  const alert = error && <p className="wr-error" role="alert">{error}</p>;
  return <section ref={panel} className="wr-panel" data-compact={p.compact || undefined} data-inline={inline || undefined}
    data-notification={(notification && respond) || undefined} aria-label={p.title + " 수신 확인"}
    onClick={event => event.stopPropagation()}
    onKeyDown={event => {
      if (editing && received && !busy && event.key === "Escape") {
        event.preventDefault(); event.stopPropagation(); close(); controls.current?.querySelector("button")?.focus();
      }
    }}>
    {!firstResponse && <div className="wr-row">
      <div className="wr-status" aria-live="polite">
        {p.assignee && !respond && <b>{p.assignee}</b>}
        {!inline && p.period?.endsWith("회차") && <span>{p.period}</span>}
        {status}
        {p.seenAt && (!inline || !p.decidedAt) && <span>{stamp(p.seenAt)} 확인</span>}
        {p.decidedAt && (!p.compact || (notification && respond)) && <span>{stamp(p.decidedAt)} 응답</span>}
        {respond && p.difficultyAt && <span>미전송 · 다시 알림 {stamp(p.difficultyAt)}</span>}
        {respond && !p.difficultyAt && p.remindAt && (!decided || planning) && <span>다시 알림 {stamp(p.remindAt)}</span>}
      </div>
      {(respond || nudge) && <div className="wr-buttons" ref={controls}>
        {respond && <>
          {!received && <button type="button" className="wr-strong" disabled={disabled} aria-haspopup="dialog" onClick={() => void save("seen")}>
            <WorkflowActionIcon icon="check" />봤어요</button>}
          <button type="button" className={received && !editing ? "wr-strong" : ""} disabled={disabled}
            aria-haspopup={notification ? undefined : "dialog"} aria-expanded={notification ? editing : undefined}
            aria-controls={editing ? pickerId : undefined} onClick={() => editing ? close() : show("choice")}>
            {editing ? "접기" : decided ? "응답 변경" : received ? "결정하기" : "바로 답하기"}</button>
          {received && !decided && !editing && <button type="button" disabled={disabled} aria-haspopup="dialog" onClick={() => show("timing")}>
            <WorkflowActionIcon icon="bellOn" />다시 알림</button>}
          {!editing && needsTime(p.decision) && <button type="button" disabled={disabled} aria-haspopup="dialog"
            onClick={() => { if (needsTime(p.decision)) show(p.decision); }}>
            <WorkflowActionIcon icon="bellOn" />알림 변경</button>}
        </>}
        {nudge && <button type="button" disabled={disabled} aria-haspopup="dialog" onClick={() => show("nudge")}>확인만 요청</button>}
      </div>}
    </div>}
    {(firstResponse || (editing && respond && !stale)) &&
      <ResponsePicker inline pickerId={pickerId} data={p} disabled={disabled} onSelect={choose} onSeen={() => void save("seen")} />}
    {!inline && !p.compact && p.kind !== "offer" && <ol className="wr-progress" aria-label="전달 현황">
      {[["전달", true], ["확인", received], ["응답", decided], [p.doneLabel ?? (p.kind==="stage"?"제출":"완료"), p.done]].map(([text, active]) =>
        <li key={String(text)} data-reached={!!active} aria-label={text + (active ? " 기록 있음" : " 기록 없음")}>
          <span>{active && <WorkflowActionIcon icon="check" />}</span>{text}
        </li>)}
    </ol>}
    {!inline && !p.compact && !received && respond && <p>‘봤어요’로 확인만 먼저 알려도 괜찮아요. 처리 방법은 나중에 정할 수 있어요.</p>}
    {!inline && (!p.compact || !respond) && <WorkScope {...p} />}
    {(!page || editing) && <>{alert}{(busy || (feedback && (!inline || nudge))) && <p role="status">{busy ? "저장 중…" : feedback}</p>}</>}
    {page && !editing && panel.current && <ResponseDialog owner={panel.current.ownerDocument} title={needsTime(page) ? "다시 확인할 시간" : page === "timing" ? "언제 결정할까요?" : page === "nudge" ? "확인만 요청" : decided ? "응답 변경" : "어떻게 답할까요?"}
      busy={busy} onClose={close}>
      <div className="wr-status">{needsTime(page) ? <span className="wr-state" data-mode="thinking">
        <WorkflowActionIcon icon="clock" />{decisions[page]}</span> : status}{p.period && <span>{p.period}</span>}</div>
      <strong className="wr-title">{p.title}</strong>
      {!needsTime(page) && <WorkScope {...p} />}
      {stale || (page === "nudge" ? !nudge : !respond) ?
        <p role="alert" className="wr-error">업무 상태가 달라졌습니다. 닫고 현재 내용을 확인해 주세요.</p>
      : needsTime(page) ? <RevisitEditor dueDate={p.dueDate} dueAt={p.dueAt} previous={page === p.decision ? p.remindAt : undefined}
          updating={page === p.decision} disabled={disabled} onSave={at => void save(page, at)} />
      : page === "nudge" ? <>
        <p>{p.assignee ? p.assignee + "님에게" : "담당자에게"} 업무가 전달됐는지만 묻습니다. 우선 처리를 요청하지 않습니다.</p>
        <button type="button" className="wr-strong" disabled={disabled} onClick={() => void save("nudge")}>확인 요청 보내기</button>
      </> : page === "timing" ? <>
        <p>확인만 전달했습니다. 지금 답하거나 다시 알림을 받으세요.{p.remindAt && " 현재 예약은 " + stamp(p.remindAt) + "입니다."}</p>
        <div className="wr-time">
          <button type="button" className="wr-strong" disabled={disabled} onClick={() => show("choice")}>지금 선택</button>
          <button type="button" disabled={disabled} onClick={() => void save("3h")}>3시간 뒤</button>
          {p.canDefer !== false && <button type="button" disabled={disabled} onClick={() => void save("tomorrow")}>하루 뒤</button>}
        </div>
      </> : <ResponsePicker data={p} disabled={disabled} onSelect={choose} onSeen={() => void save("seen")} />}
      {alert}{busy && <p role="status">저장 중…</p>}
    </ResponseDialog>}
  </section>;
}
