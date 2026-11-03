import {
  addAreaFeedback,
  areaSeed,
  areaTotals,
  stages,
  updateArea,
} from "./workstream-demo";
let areas = areaSeed(),
  selected = areas[0].id,
  role = "전체 관리자 체험",
  message = "가상 담당자와 가이드를 정하고 역할별 흐름을 체험하세요.";
const esc = (v: string) =>
  v.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
const field = (id: string, label: string, value: string) =>
  `<label for="ws-field-${id}">${label}</label><textarea id="ws-field-${id}" name="${id}" maxlength="1000" rows="2" required>${esc(value)}</textarea>`;
const ownerSelect = (id: string, current: string) =>
  `<label for="${id}">${id === "ws-new-owner" ? "새 분야 가상 담당" : "가상 분야 담당"}</label><select id="${id}" name="owner">${["미배정 (가상)", "가상 담당자 A", "가상 담당자 B", "가상 담당자 C"].map((o) => `<option ${o === current ? "selected" : ""}>${o}</option>`).join("")}</select>`;
export function workstreamView() {
  const a = areas.find((a) => a.id === selected)!,
    totals = areaTotals(areas);
  return `<section class="workstreams"><h1>분야별 공동개발</h1><p class="callout"><strong>가상자료 · 협업 관리 시연</strong> 실제 담당 지정·권한 부여·공용 저장이 아닙니다. 이 페이지 메모리에서만 바뀌며 새로고침하면 초기화됩니다. 실제 사람 이름이나 업무자료를 입력하지 마세요.</p><p>원장(전체 관리자)이 분야·가이드를 정하고, 담당자가 개발 결과와 다음 할 일을 정리합니다. 참여자가 미리보기를 보고 의견을 남기면 방향을 결정하고 다시 개발합니다.</p><ol><li>전체 관리자: 담당·가이드 설정, 막힌 사안·결정 요청 확인</li><li>분야 담당자: 코드 수정·검사 후 결과와 검토 버전 기록</li><li>검토 참여자: 같은 버전을 확인하고 의견 등록 → 관리자 결정 → 담당자 재개발</li></ol><p>각자의 AI 대화는 자동 공유되지 않습니다. 실제 코드는 권한 있는 개발자가 Git 브랜치와 검토 과정으로 변경합니다. 앱에는 가이드·상태·결과·의견·결정을 기록하며 실시간 공동 코딩이 아닙니다.</p><div class="grid" aria-label="분야 전체 현황"><article class="card">분야 <strong data-ws-total>${totals.total}</strong></article><article class="card">완료 ${totals.complete} / ${totals.total} (모의)</article><article class="card">막힌 분야 <strong data-ws-blocked>${totals.blocked}</strong> · 결정 대기 <strong data-ws-pending>${totals.pending}</strong></article></div><div class="grid">${areas.map((item) => `<article class="card"><h2>${esc(item.name)}</h2><p>${esc(item.owner)} · ${item.status}</p><p>결과: ${esc(item.result)}</p><p>다음: ${esc(item.next)}</p><p>막힘: ${esc(item.blocked || "없음")} / ${esc(item.version)}</p><button data-ws-select="${item.id}">${esc(item.name)} 분야 열기</button></article>`).join("")}</div><label for="ws-role">협업 역할 체험</label><select id="ws-role">${["전체 관리자 체험", "분야 담당자 체험", "검토 참여자 체험"].map((r) => `<option ${role === r ? "selected" : ""}>${r}</option>`).join("")}</select><p id="ws-notice" role="status" tabindex="-1">${esc(message)}</p>${role === "전체 관리자 체험" ? `<details class="card"><summary>새 가상 분야 만들기 (1. 이름 → 2. 담당 → 3. 가이드)</summary><form id="ws-create">${field("area-name", "새 분야 이름", "")}${ownerSelect("ws-new-owner", "미배정 (가상)")}${field("new-guide", "첫 가이드", "가상자료로 필요한 화면과 완료 기준을 정리해 주세요.")}<button>가상 분야 만들기</button></form><p>담당자를 아직 못 정했다면 미배정으로 두세요. 실제 알림이나 초대는 발송하지 않습니다.</p></details>` : ""}<section class="card"><h2>${esc(a.name)} · 분야 작업실</h2><p>가상 담당: ${esc(a.owner)}</p><p><strong>지금 기다리는 일:</strong> ${a.owner.startsWith("미배정") ? "전체 관리자가 담당자를 선택해야 합니다." : a.decisions.some((d) => !d.answer) ? "전체 관리자의 결정 답변을 기다립니다." : a.status === "검토" ? "검토 참여자의 확인 의견을 기다립니다." : "분야 담당자가 다음 할 일을 진행하고 결과를 기록합니다."}</p><p>받은 업무: ${esc(a.guide)}<br>다음 할 일: ${esc(a.next)}</p><p class="approval-text">가이드: ${esc(a.guide)}</p>${role === "전체 관리자 체험" ? `<form id="ws-guide">${ownerSelect("ws-owner", a.owner)}${field("guide", "개발 가이드", a.guide)}<button>가상 담당·가이드 저장</button></form>` : ""}${role === "분야 담당자 체험" ? `<form id="ws-progress"><label for="ws-stage">분야 진행 상태</label><select id="ws-stage" name="status">${stages.map((s) => `<option ${a.status === s ? "selected" : ""}>${s}</option>`).join("")}</select>${field("result", "개발 결과 요약", a.result)}${field("next", "다음 할 일", a.next)}${field("version", "검토용 모의 버전", a.version)}<label for="ws-blocked">막힌 사안</label><textarea id="ws-blocked" name="blocked" maxlength="1000">${esc(a.blocked)}</textarea><button>가상 진행 기록</button></form><p>버전 문자열을 바꾸어도 코드나 미리보기가 배포되지 않습니다.</p>` : ""}<h3>미리보기와 피드백</h3><p>의견 대상: ${esc(a.version)} · ${esc(a.id)}. 아래 연결은 고정된 가상 샘플이며 입력한 버전에 맞는 실제 배포 연결이 아닙니다.</p>${a.id === "AREA-1" ? '<button data-go="전자결재 체험">전자결재 가상 화면 열기</button>' : a.id === "AREA-2" ? '<button data-go="샘플 검토">교육일지 샘플 열기</button>' : "<p>물품 분야 미리보기는 아직 없습니다.</p>"}<form id="ws-feedback">${field("feedback", "분야 의견", "")}<button>가상 의견 등록</button></form><ul>${a.feedback.map((f) => `<li>${esc(f.id)} · ${esc(f.version)} · ${f.version === a.version ? "현재 모의 버전" : "이전 모의 버전 의견 — 재확인 필요"}: ${esc(f.body)}</li>`).join("")}</ul><h3>결정 요청과 답변</h3><form id="ws-request">${field("request", "결정 요청", "")}<button>가상 결정 요청</button></form>${a.decisions.map((d, i) => `<article><p>${esc(d.request)}</p><p>결정: ${esc(d.answer || "대기")}</p>${role === "전체 관리자 체험" && !d.answer ? `<form data-ws-answer="${i}">${field(`answer-${i}`, "관리자 모의 결정", "")}<button>가상 결정 기록</button></form>` : ""}</article>`).join("")}</section></section>`;
}
export function bindWorkstreams(render: () => void) {
  const refresh = () => {
    render();
    document.querySelector<HTMLElement>("#ws-notice")?.focus();
  };
  document.querySelectorAll<HTMLButtonElement>("[data-ws-select]").forEach(
    (b) =>
      (b.onclick = () => {
        selected = b.dataset.wsSelect!;
        message =
          "분야를 선택했습니다. 저장하지 않은 입력은 화면 전환 시 사라집니다.";
        refresh();
      }),
  );
  document.querySelector<HTMLSelectElement>("#ws-role")!.onchange = (e) => {
    role = (e.target as HTMLSelectElement).value;
    message = "역할 시연만 전환했습니다. 실제 권한은 바뀌지 않습니다.";
    refresh();
  };
  document.querySelectorAll<HTMLFormElement>(".workstreams form").forEach(
    (form) =>
      (form.onsubmit = (e) => {
        e.preventDefault();
        if (!form.isConnected) return;
        const data = new FormData(form),
          value = (name: string) => String(data.get(name) ?? "").trim();
        const a = areas.find((a) => a.id === selected)!;
        try {
          let changed = a;
          if (form.id === "ws-create") {
            const name = value("area-name"),
              guide = value("new-guide");
            if (!name || name.length > 100 || !guide || guide.length > 1000)
              throw new Error(
                "분야 이름(100자 이내)과 첫 가이드를 확인하세요.",
              );
            if (areas.some((item) => item.name === name))
              throw new Error(
                "같은 이름의 분야가 있습니다. 기존 분야를 열어 주세요.",
              );
            const id = `AREA-${areas.length + 1}`;
            areas = [
              ...areas,
              {
                id,
                name,
                owner: value("owner"),
                guide,
                status: "계획",
                result: "아직 개발 결과 없음",
                next: "가이드를 읽고 첫 작업을 정리하세요",
                blocked: "",
                version: "미리보기 없음",
                feedback: [],
                decisions: [],
              },
            ];
            selected = id;
            message =
              "가상 분야를 만들었습니다. 실제 업무 전달이나 초대는 실행하지 않았습니다.";
            refresh();
            return;
          }
          if (form.id === "ws-guide" && role === "전체 관리자 체험")
            changed = updateArea(a, {
              owner: value("owner"),
              guide: value("guide"),
            });
          else if (form.id === "ws-progress" && role === "분야 담당자 체험")
            changed = updateArea(a, {
              status: value("status"),
              result: value("result"),
              next: value("next"),
              version: value("version"),
              blocked: value("blocked"),
            });
          else if (form.id === "ws-feedback")
            changed = addAreaFeedback(a, value("feedback"));
          else {
            const answerIndex = form.dataset.wsAnswer;
            const text = value(
              answerIndex === undefined ? "request" : `answer-${answerIndex}`,
            );
            if (!text || text.length > 1000)
              throw new Error("내용을 1~1,000자로 입력하세요.");
            if (form.id === "ws-request")
              changed = {
                ...a,
                decisions: [...a.decisions, { request: text, answer: "" }],
              };
            else if (answerIndex !== undefined && role === "전체 관리자 체험")
              changed = {
                ...a,
                decisions: a.decisions.map((d, i) =>
                  i === Number(answerIndex) && !d.answer
                    ? { ...d, answer: text }
                    : d,
                ),
              };
          }
          areas = areas.map((item) => (item.id === a.id ? changed : item));
          message =
            "가상 기록 완료. 다른 참여자에게 공유되거나 실제 권한이 부여되지 않았습니다.";
          refresh();
        } catch (error) {
          document.querySelector("#ws-notice")!.textContent =
            error instanceof Error ? error.message : "가상 기록 실패";
        }
      }),
  );
}
