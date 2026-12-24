import { useEffect, useRef, useState } from "react";

export type LocalChoiceItem = {
  id: string; title: string; late: boolean; dueToday: boolean;
  review: boolean; reminder: boolean; unlocks: number;
};

const options = {
  expectedInputs: [{ type: "text", languages: ["en"] }],
  expectedOutputs: [{ type: "text", languages: ["en"] }],
};
type Session = {
  prompt: (input: string, options: { signal: AbortSignal }) => Promise<string>;
  destroy: () => void;
};
type DeviceModel = {
  availability: (config: typeof options) => Promise<string>;
  create: (config: typeof options & { signal: AbortSignal }) => Promise<Session>;
};

function nativeModel(win: Window | null) {
  const api = (win as (Window & { LanguageModel?: DeviceModel }) | null)?.LanguageModel;
  // A script-provided fallback may send prompts off-device.
  if (!win?.isSecureContext || !api || ![api.availability, api.create].every(method =>
    typeof method === "function" && /\{\s*\[native code\]\s*\}$/.test(Function.prototype.toString.call(method)))) return;
  return api;
}

// Availability can change after the button is shown. Check again at click time
// and do not enter the browser's model installation flow.
export async function openReadySession(api: DeviceModel | undefined, signal: AbortSignal) {
  if (!api || signal.aborted || await api.availability(options) !== "available" || signal.aborted) return;
  return api.create({ ...options, signal });
}

const ordinal = (index: number) => String.fromCharCode(65 + index);
const count = (n: number) => Number.isSafeInteger(n) && n > 0 ? n : 0;
const eligible = (items: readonly LocalChoiceItem[]) =>
  (items[0]?.reminder ? items.filter(item => item.reminder) : items).slice(0, 26);

export function localChoicePrompt(items: readonly LocalChoiceItem[]) {
  // Always build new rows from scalar allowlisted features. Never pass through
  // the input objects, identifiers, titles, free text or the user's question.
  const rows = eligible(items).map((item, index) => ({
    key: ordinal(index), reminder: item.reminder === true, overdue: item.late === true,
    today: item.dueToday === true, review: item.review === true, unlocks: count(item.unlocks),
  }));
  return [
    "Pick one task to do first. Favor reminders, overdue work, deadlines today and unblocking others.",
    "Reply ONLY with its letter, a space and one true reason: reminder, overdue, today, review, unlocks (positive count), or first (A only).",
    "Example format: A first", JSON.stringify(rows),
  ].join("\n");
}

export function localChoiceAdvice(items: readonly LocalChoiceItem[], answer: string) {
  const match = /^([A-Z]) (reminder|overdue|today|review|unlocks|first)$/.exec(answer.trim());
  if (!match) return;
  const item = eligible(items)[match[1].charCodeAt(0) - 65];
  if (!item) return;
  const reasons: Record<string, string | false> = {
    reminder: item.reminder && "재요청이 왔어요.",
    overdue: item.late && "기한이 지났어요.",
    today: item.dueToday && "오늘이 마감이에요.",
    review: item.review && "내 확인이 필요해요.",
    unlocks: count(item.unlocks) > 0 && "다음 업무 " + count(item.unlocks) + "건을 진행할 수 있어요.",
    first: match[1] === "A" && "업무 규칙과 같은 순서예요.",
  };
  const reason = reasons[match[2]];
  return reason ? { title: item.title, reason } : undefined;
}

export function LocalChoice({ choices }: { choices: readonly LocalChoiceItem[] }) {
  const root = useRef<HTMLDivElement>(null);
  const request = useRef<AbortController | null>(null);
  const [state, setState] = useState<"checking" | "unavailable" | "ready" | "busy" | "failed">("checking");
  const [advice, setAdvice] = useState<ReturnType<typeof localChoiceAdvice>>();
  const compare = eligible(choices).length > 1;
  const model = () => nativeModel(root.current?.ownerDocument.defaultView ?? null);
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const available = compare && await model()?.availability(options) === "available";
        if (alive) setState(available ? "ready" : "unavailable");
      } catch { if (alive) setState("unavailable"); }
    })();
    return () => { alive = false; request.current?.abort(); };
  }, [compare]);

  async function review() {
    if (request.current || !compare) return;
    const controller = new AbortController();
    const { signal } = controller;
    request.current = controller;
    setState("busy");
    let session: Session | undefined;
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      session = await openReadySession(model(), signal);
      if (!session) {
        if (!signal.aborted) setState("unavailable");
        return;
      }
      if (signal.aborted) return;
      const output = await session.prompt(localChoicePrompt(choices), { signal });
      const result = localChoiceAdvice(choices, output);
      if (!signal.aborted && result) {
        setAdvice(result);
        setState("ready");
      }
    } catch { /* Keep the original ranking on every failure. */ }
    finally {
      clearTimeout(timer);
      request.current = null;
      if (root.current) setState(prev => prev === "busy" ? "failed" : prev);
      session?.destroy();
    }
  }

  if (!compare) return null;
  return <div className="ta-local-choice" ref={root} aria-live="polite">
    {advice ? <small>기기 AI 추천 · <strong>{advice.title}</strong> {advice.reason}</small>
      : state === "ready" ? <button type="button" onClick={review}>기기 AI로 순서 검토</button>
      : state === "busy" ? <small>기기에서 업무 순서를 검토하고 있어요.</small>
      : state === "unavailable" ? <small>기기 AI 미지원 · 업무 규칙으로 분석</small>
      : state === "failed" ? <small>기기 AI 검토를 마치지 못해 업무 규칙 순서를 유지했어요.</small> : null}
  </div>;
}
