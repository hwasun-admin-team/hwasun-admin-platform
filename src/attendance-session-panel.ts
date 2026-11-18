import type { SupabaseClient } from "@supabase/supabase-js";
import type { OpsSnapshot } from "./operations-types";

type Scope = { client: SupabaseClient; projectId: string; userId: string };
type Session = {
  roster: Record<string, string>;
  marks: Record<string, string>;
  revision: number;
  confirmed: boolean;
  canWrite: boolean;
  canConfirm: boolean;
  notices: { enrollmentId: string; threshold: number; dates: string[] }[];
};

export function mountAttendanceSession(
  host: HTMLElement,
  snapshot: OpsSnapshot,
  programId: string,
  getScope: () => Scope | null,
) {
  const activeScope = getScope();
  const program = snapshot.programs.find((entry) => entry.id === programId);
  if (!activeScope || activeScope.projectId !== snapshot.projectId || !program) return;
  const scope: Scope = activeScope;
  if (host.nextElementSibling?.classList.contains("attendance-session-panel")) return;
  const panel = document.createElement("section");
  panel.className = "attendance-session-panel";
  panel.innerHTML = '<h2>회차 출결 원장</h2><label>수업 회차 <select><option value="">수업일 선택</option></select></label><p role="status"></p><div></div>';
  host.after(panel);
  const date = panel.querySelector("select")!;
  const status = panel.querySelector("p")!;
  const body = panel.querySelector("div")!;
  for (const day of [...new Set(program.data.sessionDates ?? [])].sort()) {
    date.add(new Option(day, day));
  }
  if (date.options.length === 1) status.textContent = "과목에 수업일을 먼저 등록해 주세요.";

  const current = () => {
    const active = getScope();
    return panel.isConnected && active?.userId === scope.userId && active?.projectId === scope.projectId;
  };
  async function load(sessionDate: string, write?: { revision: number; marks: Record<string, string>; confirm: boolean }) {
    const { data, error } = await scope.client.rpc("portal_attendance_session", {
      p_project_id: scope.projectId, p_actor_id: scope.userId, p_program_id: programId, p_date: sessionDate,
      ...(write && { p_expected_revision: write.revision, p_marks: write.marks, p_confirm: write.confirm }),
    });
    if (!current() || date.value !== sessionDate) return;
    if (error || !data) {
      status.textContent = error?.code === "40001" ? "다른 담당자가 수정했습니다. 회차를 다시 불러와 확인해 주세요."
        : ["PGRST202", "42883"].includes(error?.code ?? "") ? "서버 출결 원장 연결을 기다리고 있습니다."
        : "출결 요청을 완료하지 못했습니다. 권한과 수업일을 확인해 주세요.";
      return;
    }
    display(data as Session);
  }

  const learnerName = (id: string) => snapshot.learners.find((row) => row.id === id)?.data.name ?? "명부 확인 필요";
  function display(session: Session) {
    body.replaceChildren();
    const entries = Object.entries(session.roster).sort((a, b) => learnerName(a[1]).localeCompare(learnerName(b[1]), "ko"));
    const missing = entries.filter(([key]) => !session.marks[key]).length;
    status.textContent = `${session.confirmed ? "확정" : session.revision ? "임시 저장" : "미저장"} · 미입력 ${missing}명`;
    const fieldset = document.createElement("fieldset");
    const canEdit = session.canWrite && (!session.confirmed || session.canConfirm);
    const inputs = new Map<string, HTMLSelectElement>();
    for (const [key, learnerId] of entries) {
      const label = document.createElement("label");
      label.textContent = learnerName(learnerId) + " ";
      const select = document.createElement("select");
      for (const [value, title] of [["", "미입력"], ["present", "출석"], ["absent", "결석"]]) {
        select.add(new Option(title, value));
      }
      if (session.canConfirm || session.marks[key] === "unexcused") {
        select.add(new Option("결석 · 무단", "unexcused"));
      }
      select.value = session.marks[key] ?? "";
      select.disabled = !canEdit;
      label.append(select);
      fieldset.append(label);
      inputs.set(key, select);
    }
    function addAction(title: string, confirm: boolean) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = title;
      button.onclick = async () => {
        if (!current()) return;
        const marks = Object.fromEntries([...inputs].flatMap(([id, input]) => input.value ? [[id, input.value]] : []));
        if (confirm && Object.keys(marks).length !== entries.length) {
          status.textContent = "미입력된 출결을 확인한 뒤 확정해 주세요.";
          return;
        }
        fieldset.disabled = true;
        date.disabled = true;
        try { await load(date.value, { revision: session.revision, marks, confirm }); }
        finally { fieldset.disabled = false; date.disabled = false; }
      };
      fieldset.append(button);
    }
    if (entries.length && canEdit && !session.confirmed) addAction("임시 저장", false);
    if (entries.length && session.canConfirm) addAction(session.confirmed ? "정정 확정" : "출결 확정", true);
    body.append(fieldset);
    if (session.notices.length) {
      const heading = document.createElement("h3");
      heading.textContent = "과목별 무단결석 확인";
      const list = document.createElement("ul");
      for (const notice of session.notices) {
        const learner = snapshot.enrollments.find((row) => row.id === notice.enrollmentId)?.data.learnerId;
        const item = document.createElement("li");
        item.textContent = `${learnerName(learner ?? "")} · ${notice.threshold === 2 ? "교육팀 사전 확인" : "관리자 수강 종료 검토"} · ${notice.dates.join(", ")}`;
        list.append(item);
      }
      body.append(heading, list);
    }
  }
  date.onchange = () => {
    body.replaceChildren();
    status.textContent = date.value ? "출결 조회 중…" : "";
    if (date.value) void load(date.value);
  };
}
