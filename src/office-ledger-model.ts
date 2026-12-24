import { opsDate } from "./operations-model";

export type LedgerKind = "official" | "safety" | "volunteer";
export type LedgerValues = Record<string, string>;
// A search reference independent of sort order, never an access key or an issued number.
export function ledgerReference(kind:LedgerKind,id:string) {
  const serial=Number.parseInt(id.slice(-12),16).toString(36).toUpperCase().padStart(10,"0");
  return ({official:"D",safety:"S",volunteer:"V"})[kind]+"-"+serial.slice(0,5)+"-"+serial.slice(5);
}
export type LedgerRecord = {
  id: string; revision: number; values: LedgerValues;
  assigneeId: string | null; updatedAt: string; reason: string;
};
export type LedgerSnapshot = {
  canWrite: boolean; records: LedgerRecord[]; assignees: { id: string; name: string }[];
};
export type LedgerField = {
  key: string; label: string; type: "text" | "date" | "time" | "number" | "select" | "textarea";
  options?: string[]; required?: boolean; placeholder?: string; hint?: string; maxLength?: number;
};

const inbound = ["접수", "배부", "처리 중", "회신 완료", "회신 불필요", "취소"];
const sent = ["부분 발송", "반송", "발송 완료"];
const outbound = ["발신 준비", ...sent, "취소"];
const pendingRepair = ["조치 필요", "수리 중", "재점검 대기", "재점검 보완"];
const inspection = ["점검 예정", "미점검", "정상", "해당 없음", ...pendingRepair, "재점검 완료", "취소"];
const verified = ["활동 확인", "발급 기록"];
const volunteering = ["배치 예정", "확인 보류", ...verified, "취소"];
const done: Record<LedgerKind, string[]> = {
  official: ["회신 완료", "회신 불필요", "발송 완료", "취소"],
  safety: ["정상", "해당 없음", "재점검 완료", "취소"],
  volunteer: [...verified, "취소"],
};

export function statuses(kind: LedgerKind): string[] {
  if (kind === "official") return [...inbound.slice(0, -1), ...outbound];
  return [...(kind === "safety" ? inspection : volunteering)];
}

export function defaultValues(kind: LedgerKind, today: string): LedgerValues {
  const initial = { date: today, title: "", owner: "", status: statuses(kind)[0] };
  if (kind === "official") return { ...initial, direction: "수신", number: "", agency: "" };
  if (kind === "safety") return { ...initial, facility: "", place: "" };
  return { ...initial, code: "", place: "" };
}

export function isDone(kind: LedgerKind, v: LedgerValues): boolean {
  return done[kind].includes(v.status);
}

/** Only use an actual due date or a scheduled activity. Receipt is not a reply deadline. */
export function dueDate(kind: LedgerKind, v: LedgerValues): string {
  if (isDone(kind, v)) return "";
  if (kind === "volunteer") return v.date || "";
  if (kind === "safety" && !v.due && ["점검 예정", "미점검"].includes(v.status)) return v.date || "";
  return v.due || "";
}

type Rule = LedgerField & { hidden?: boolean };
function field(key: string, label: string, type: LedgerField["type"], required: boolean, extra: Partial<Rule> = {}): Rule {
  const limit = type === "text" ? 120 : type === "textarea" ? 500 : undefined;
  return { key, label, type, required, ...(limit ? { maxLength: limit } : {}), ...extra };
}
function status(choices: string[]) {
  return field("status", "처리 상태", "select", true, { options: [...choices] });
}
function common(evidence: boolean, hint: string, note = false): Rule[] {
  return [
    field("evidence", "근거 자료", "textarea", evidence, { hint }),
    field("note", "업무 메모", "textarea", note,
      note ? { hint: "점검하지 못했거나 해당 사항이 없는 이유를 남겨 주세요." } : {}),
  ];
}

export const officialAudiences = {
  private: "관리자만", education: "교육팀", admin: "행정팀", staff: "전체 직원", individual: "직원 지정",
};
export type OfficialAudience = keyof typeof officialAudiences;
export function receivedScope(v: LedgerValues, assignee?:string|null):OfficialAudience {
  if (v.visibility && Object.hasOwn(officialAudiences,v.visibility)) return v.visibility as OfficialAudience;
  return !v.visibility&&assignee ? "individual" : "private";
}

function officialFields(v: LedgerValues): Rule[] {
  const received = v.direction !== "발신";
  const reply = v.status === "회신 완료";
  const delivery = reply || sent.includes(v.status);
  const noReply = v.status === "회신 불필요";
  return [
    field("direction", "수발신 구분", "select", true, { options: ["수신", "발신"] }),
    status(received ? inbound : outbound),
    field("date", "수발일", "date", true),
    field("number", "문서번호", "text", !received, { placeholder: "시행문에 적힌 번호" }),
    field("agency", "상대 기관", "text", !received, { placeholder: received ? "보낸 기관" : "받는 기관" }),
    field("owner", "담당자", "text", !received),
    field("title", "제목", "text", true),
    field("receipt", "내부 처리번호", "text", false),
    field("due", "회신 기한", "date", false, { hidden: !received || noReply }),
    field("reply", "회신 문서번호", "text", reply, { hidden: !received || noReply || !reply && v.status !== "처리 중" }),
    field("sentDate", "전달일", "date", delivery, { hidden: !delivery }),
    field("sentTime", "전달 시각", "time", delivery, { hidden: !delivery }),
    ...common(delivery || noReply, noReply ? "회신이 필요 없는 근거를 남겨 주세요." :
      delivery ? "실제 전달 결과를 확인할 수 있는 발송 기록이나 접수증 번호를 적어 주세요." :
      "원문이나 붙임의 보관 위치를 적어 주세요. 실제 발송은 승인된 경로에서 진행합니다."),
  ];
}

function safetyFields(v: LedgerValues): Rule[] {
  const reviewed = v.status === "재점검 완료" || v.status === "재점검 보완";
  const repaired = reviewed || v.status === "재점검 대기";
  const issue = reviewed || pendingRepair.includes(v.status);
  return [
    field("facility", "시설 번호·명", "text", true),
    field("place", "장소·구역", "text", true),
    field("title", "점검 항목", "text", true),
    status(inspection),
    field("date", v.status === "점검 예정" ? "점검 예정일" : "점검일", "date", true),
    field("owner", "담당자", "text", true, { placeholder: issue ? "조치 담당자" : "점검 담당자" }),
    field("due", "조치 기한", "date", issue, { hidden: !issue }),
    field("action", "조치 내용", "textarea", repaired, { hidden: !issue }),
    field("actionDate", "조치일", "date", repaired, { hidden: !issue }),
    field("reviewer", "재점검자", "text", reviewed, { hidden: !repaired }),
    field("checked", "재점검일", "date", reviewed, { hidden: !reviewed }),
    field("next", "다음 점검일", "date", false),
    ...common(reviewed, reviewed ? "현장 재점검 결과와 확인 자료 번호를 기록하세요." :
      "점검·수리 자료 번호를 적어 주세요. 민감한 사건 내용은 보호된 기록에만 남겨 주세요.",
    ["미점검", "해당 없음"].includes(v.status)),
  ];
}

function volunteerFields(v: LedgerValues): Rule[] {
  const scheduled = v.status === "배치 예정";
  const accepted = verified.includes(v.status);
  const showActual = accepted || v.status === "확인 보류";
  const issued = v.status === "발급 기록";
  return [
    field("code", "봉사자 관리번호", "text", true, {
      maxLength: 13, placeholder: "예) V-102", hint: "이름이나 연락처를 입력하지 마세요. 승인된 관리번호를 사용합니다.",
    }),
    status(volunteering),
    field("date", "활동일", "date", true),
    field("place", "장소", "text", true),
    field("title", "활동 내용", "text", true),
    field("owner", "담당자", "text", true, { placeholder: "현장 확인 담당자" }),
    field("planStart", "예정 시작", "time", scheduled),
    field("planEnd", "예정 종료", "time", scheduled),
    field("start", "실제 시작", "time", accepted, { hidden: !showActual }),
    field("end", "실제 종료", "time", accepted, { hidden: !showActual }),
    field("rest", "제외 시간(분)", "number", accepted, { hidden: !showActual, hint: "휴게 시간을 분으로 적고, 없으면 0을 입력하세요." }),
    field("checked", "확인일", "date", accepted, { hidden: !accepted }),
    field("certificate", "발급 처리번호", "text", issued, { hidden: !issued, hint: "기존 절차에서 발급한 확인서 번호를 적어 주세요." }),
    ...common(accepted, "현장 출석과 실제 활동 시간을 확인한 근거를 적어 주세요. 유급 보조활동은 제외합니다."),
  ];
}

const rulesFor = { official: officialFields, safety: safetyFields, volunteer: volunteerFields };

/** The editor can keep its draft intact while submitting only currently relevant fields. */
export function fieldsFor(kind: LedgerKind, v: LedgerValues): LedgerField[] {
  return rulesFor[kind](v).filter(f => !f.hidden).map(({ hidden, ...field }) => field);
}

const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const excluded = /^(?:0|[1-9]\d{0,3})$/;
const personCode = /^[A-Za-z]{1,6}-?[0-9]{1,6}$/;
const normalizedCode = (s: string) => s.toUpperCase().replace("-", "");
const documentKey = (s: string) => s.toLowerCase().replace(/\s/g, "");
const seoulTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
export function seoulClock(now = new Date()): string {
  return seoulTime.format(now);
}

/** Never supply missing time from the proposed schedule or assume an empty break means zero. */
export function volunteerMinutes(v: LedgerValues): number {
  if (!verified.includes(v.status) || !clock.test(v.start) || !clock.test(v.end) || !excluded.test(v.rest)) return 0;
  return Math.max(0, minutes(v.end) - minutes(v.start) - Number(v.rest));
}

type Errors = Record<string, string>;

function fieldErrors(kind: LedgerKind, v: LedgerValues): Errors {
  const fields = rulesFor[kind](v);
  const errors: Errors = {};
  for (const key of Object.keys(v)) {
    if (kind==="official" && v.direction==="수신") {
      if (key==="visibility") {
        if(typeof v.visibility!=="string"||!Object.hasOwn(officialAudiences,v.visibility)) errors.visibility="공개 범위를 선택해 주세요.";
        continue;
      }
      if (key==="files") {
        const ids=typeof v.files==="string"?v.files.split(","):[];
        if(!ids.length||ids.length>11||new Set(ids).size!==ids.length||
          ids.some(id=>!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id))) errors.files="첨부 파일 목록을 확인해 주세요.";
        continue;
      }
    }
    if (!fields.some(f => f.key === key)) return { status: "이 대장에서 사용할 수 없는 항목이 있습니다." };
  }
  for (const f of fields) {
    const key = f.key, value = v[key];
    if (!Object.hasOwn(v, key) || value === "") {
      if (f.required) errors[key] = f.type === "select" ? "항목을 선택해 주세요." : "필수 항목을 입력해 주세요.";
      continue;
    }
    if (typeof value !== "string" || value !== value.trim() ||
        /[\x00-\x09\x0b-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/.test(value) || f.type !== "textarea" && value.includes("\n")) {
      errors[key] = "앞뒤 공백과 사용할 수 없는 문자를 확인해 주세요.";
    } else if (f.maxLength && Array.from(value).length > f.maxLength) {
      errors[key] = f.maxLength + "자 이내로 입력해 주세요.";
    } else if (f.type === "select" && !f.options?.includes(value)) {
      errors[key] = "선택할 수 있는 항목을 확인해 주세요.";
    } else if (f.type === "date" && !opsDate(value)) {
      errors[key] = "날짜를 연·월·일 순으로 확인해 주세요.";
    } else if (f.type === "time" && !clock.test(value)) {
      errors[key] = "시각을 24시간제로 확인해 주세요.";
    }
  }
  return errors;
}

function officialErrors(v: LedgerValues, today: string, others: LedgerRecord[], errors: Errors) {
  if (v.date > today) errors.date = "실제 수발일은 오늘까지 입력할 수 있습니다.";
  if (v.due && v.due < v.date) errors.due = "회신 기한은 수발일보다 빠를 수 없습니다.";
  if (v.sentDate && (v.sentDate < v.date || v.sentDate > today)) errors.sentDate = "수발일부터 오늘 사이의 전달일을 선택하세요.";
  if (v.sentDate && !v.sentTime) errors.sentTime = "전달 시각도 입력해 주세요.";
  if (v.sentTime && !v.sentDate) errors.sentDate = "전달일도 입력해 주세요.";
  for (const { values: old } of others) {
    if (old.date.slice(0, 4) !== v.date.slice(0, 4)) continue;
    if (v.number && old.number && v.agency && old.agency && v.direction === old.direction && documentKey(v.agency) === documentKey(old.agency) &&
        documentKey(v.number) === documentKey(old.number)) errors.number = "같은 연도와 기관에 이 문서번호가 있습니다. 기존 기록을 확인해 주세요.";
    if (v.receipt && old.receipt && documentKey(old.receipt) === documentKey(v.receipt))
      errors.receipt = "이 연도에 이미 등록한 내부 처리번호입니다.";
  }
}

function safetyErrors(v: LedgerValues, today: string, previous: LedgerRecord | undefined, errors: Errors) {
  if (previous && pendingRepair.includes(previous.values.status) &&
      !pendingRepair.includes(v.status) && v.status !== "재점검 완료" && v.status !== "취소")
    errors.status = "미조치 항목은 현장 재점검을 마친 후에 완료할 수 있습니다.";
  if (!["점검 예정", "취소"].includes(v.status) && v.date > today) errors.date = "실제 점검일은 오늘까지 입력할 수 있습니다.";
  if (v.due && v.due < v.date) errors.due = "조치 기한은 점검일보다 빠를 수 없습니다.";
  if (v.actionDate && (v.actionDate < v.date || v.actionDate > today)) errors.actionDate = "점검일부터 오늘 사이의 조치일을 선택하세요.";
  if (v.checked && !v.actionDate) errors.actionDate = "현장 조치를 마친 날짜를 입력해 주세요.";
  if (v.checked && (v.checked < v.actionDate || v.checked > today)) errors.checked = "조치일부터 오늘 사이의 재점검일을 선택하세요.";
  if (v.next && v.next <= v.date) errors.next = "다음 점검일은 이번 점검일 이후로 선택하세요.";
}

function volunteerErrors(v: LedgerValues, today: string, others: LedgerRecord[], errors: Errors) {
  const accepted = verified.includes(v.status);
  if (!personCode.test(v.code)) errors.code = "영문 1~6자와 숫자 1~6자를 사용하세요. 중간에 붙임표 한 개를 넣을 수 있습니다.";
  if (accepted && v.date > today) errors.date = "아직 지나지 않은 활동일입니다.";
  if (v.checked && (v.checked < v.date || v.checked > today)) errors.checked = "활동일부터 오늘 사이의 확인일을 선택하세요.";
  for (const [start, end] of [["planStart", "planEnd"], ["start", "end"]]) {
    if (!v[start] && !v[end]) continue;
    if (!v[start]) errors[start] = "시작 시각도 입력해 주세요.";
    else if (!v[end]) errors[end] = "종료 시각도 입력해 주세요.";
    else if (v[start] >= v[end]) errors[end] = "같은 날 시작 시각보다 늦게 끝나야 합니다.";
  }
  if (v.rest && (!v.start || !v.end || !excluded.test(v.rest) || Number(v.rest) >= minutes(v.end) - minutes(v.start)))
    errors.rest = "실제 활동 시간보다 짧은 제외 시간을 0 이상의 정수로 입력하세요.";
  if (v.status !== "배치 예정" && !accepted) return;
  const start = accepted ? "start" : "planStart", end = accepted ? "end" : "planEnd";
  // Compare half-open intervals; adjacent slots may share an endpoint.
  const overlap = others.some(({ values: old }) => (accepted ? verified.includes(old.status) : old.status === "배치 예정") &&
    v.date === old.date && normalizedCode(v.code) === normalizedCode(old.code) &&
    v[start] < old[end] && old[start] < v[end]);
  if (overlap) errors[start] = accepted ? "같은 봉사자의 확인된 활동 시간과 겹칩니다." : "같은 봉사자의 다른 배치 시간과 겹칩니다.";
}

/** Mirror server checks for prompt feedback. The server also checks rows not loaded here. */
export function validateLedger(kind: LedgerKind, values: LedgerValues, today: string, records: LedgerRecord[], previous?: LedgerRecord, localTime = "23:59"): Errors {
  if (!Object.hasOwn(rulesFor, kind) || !values || typeof values !== "object" || Array.isArray(values))
    return { status: "대장과 입력 항목을 다시 확인해 주세요." };
  if (!opsDate(today) || !clock.test(localTime)) return { date: "기준 날짜와 시각을 확인해 주세요." };
  const errors = fieldErrors(kind, values);
  if (Object.keys(errors).length) return errors;
  const others = records.filter(row => row.id !== previous?.id);
  if (kind === "official") {
    officialErrors(values, today, others, errors);
    if (values.sentDate === today && values.sentTime > localTime && (values.status === "회신 완료" || sent.includes(values.status)))
      errors.sentTime = "아직 지나지 않은 시각에는 전달을 기록할 수 없습니다.";
  } else if (kind === "safety") {
    safetyErrors(values, today, previous, errors);
  } else {
    volunteerErrors(values, today, others, errors);
    if (verified.includes(values.status) && values.date === today && values.end > localTime)
      errors.end = "활동이 끝난 후 실제 종료 시각을 확인하세요.";
  }
  return errors;
}
