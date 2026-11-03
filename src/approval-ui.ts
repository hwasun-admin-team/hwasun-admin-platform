import {
  actOnDemo,
  demoSeed,
  demoStatuses,
  saveDemoDraft,
  type DemoDocument,
  type DemoDraft,
  type DemoKind,
  type DemoRole,
} from "./approval-demo";
let documents = demoSeed(),
  selectedId = documents[0].id,
  role: DemoRole = "작성자 체험",
  newKind: DemoKind = "지출품의",
  message = "먼저 가상 초안을 저장·제출하고 검토자 체험으로 전환해 보세요.";
const esc = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
const selected = () => documents.find((doc) => doc.id === selectedId);
const emptyDraft = (): DemoDraft => ({
  kind: newKind,
  title: "",
  date: "2026-11-03",
  body: "",
  amount: 10000,
  observation: "",
});
export function approvalDemoView() {
  const doc = selected(),
    draft = doc ?? emptyDraft(),
    editable =
      role === "작성자 체험" &&
      (!doc || ["작성 중", "반려"].includes(doc.status));
  return `<section class="approval-demo"><header><p class="eyebrow">SIMULATION · 독립 가상자료 체험</p><h1>전자결재 흐름 체험</h1><p class="callout"><strong>실제 결재가 아닙니다.</strong> 이 화면은 로그인·회원권한과 별개의 공개 가상 샘플입니다. 입력은 현재 페이지 메모리에만 남고 새로고침하면 초기 예시로 돌아옵니다. DB 저장·공유·메일·전자서명·금전 결제가 없습니다. 실제 이름, 교육생 정보, 계좌·거래 정보는 입력하지 마세요.</p><ol><li>작성자 체험: 가상 문서 작성 → 초안 저장 → 모의 제출</li><li>검토자 체험: 제출 내용 확인 → 모의 승인 또는 사유를 적고 반려</li><li>반려되면 작성자 체험에서 수정·저장 후 다시 제출</li></ol><p>체험 역할 전환은 로그인이나 실제 권한 부여가 아닙니다. 승인 화면의 ‘가상 원장’은 실제 원장 서명이 아닙니다.</p></header><div class="grid" aria-label="모의 결재 대시보드">${demoStatuses.map((status) => `<article class="card"><h2>${status}</h2><strong class="number" data-demo-count="${status}">${documents.filter((doc) => doc.status === status).length}<small>건</small></strong></article>`).join("")}</div><div class="row"><div><label for="approval-role">체험 화면</label><select id="approval-role"><option ${role === "작성자 체험" ? "selected" : ""}>작성자 체험</option><option ${role === "검토자 체험" ? "selected" : ""}>검토자 체험</option></select></div><button data-demo-new="지출품의" ${role !== "작성자 체험" ? "disabled" : ""}>가상 지출품의 만들기</button><button data-demo-new="교육일지" ${role !== "작성자 체험" ? "disabled" : ""}>가상 교육일지 만들기</button></div><p id="approval-notice" tabindex="-1" role="status" aria-live="polite">${esc(message)}</p><div class="approval-layout"><aside class="card"><h2>가상 문서 목록</h2>${documents.map((item) => `<button class="approval-item" data-demo-select="${item.id}" aria-pressed="${selectedId === item.id}">${esc(item.id)} · ${item.kind}<br>${esc(item.title)}<br>${item.status}</button>`).join("")}</aside><section class="card" aria-label="가상 문서 편집"><h2>${doc ? esc(doc.id) : "새 가상 문서"} · ${draft.kind}</h2><p data-demo-status>상태: ${doc?.status ?? "작성 중"} / 가상 작성자 → 가상 원장</p>${editable ? `<form id="approval-form"><label>가상 문서 제목<input name="title" required maxlength="100" value="${esc(draft.title)}"></label><label>가상 문서 날짜<input name="date" type="date" required value="${esc(draft.date)}"></label>${draft.kind === "지출품의" ? `<label>가상 품의 금액 (원)<input name="amount" type="number" min="1" max="100000000" step="1" required value="${draft.amount}"></label><p>품의 금액은 계획 값입니다. 승인해도 구매·송금·결제가 실행되지 않습니다.</p>` : "<p>가상 강사 · 가상 참여자 A/B/C만 사용하는 예시입니다.</p>"}<label for="approval-body">${draft.kind === "지출품의" ? "가상 지출 목적·내역" : "가상 활동 내용"}</label><textarea id="approval-body" name="body" rows="5" required maxlength="1500">${esc(draft.body)}</textarea>${draft.kind === "교육일지" ? `<label for="approval-observation">가상 관찰 기록</label><textarea id="approval-observation" name="observation" rows="4" required maxlength="1000">${esc(draft.observation)}</textarea><p>사진은 아래 인쇄 예시의 자리만 표시합니다. 업로드 기능은 없습니다.</p>` : ""}<button type="submit" class="primary">가상 초안 저장</button></form>` : `<p>현재 상태와 체험 역할에서는 편집하지 않습니다. 아래 A4 예시에서 저장된 내용을 확인하세요.</p>`}${doc?.status === "작성 중" && role === "작성자 체험" ? '<button id="approval-submit">저장된 초안 모의 제출</button><p>편집 중인 내용은 먼저 초안 저장을 눌러야 제출에 반영됩니다.</p>' : ""}${doc?.status === "승인 대기" && role === "검토자 체험" ? '<label for="approval-note">반려 사유 / 검토 의견</label><textarea id="approval-note" maxlength="500" rows="3" placeholder="반려 시 수정할 내용을 반드시 적어 주세요."></textarea><button data-demo-decision="승인">모의 승인</button> <button data-demo-decision="반려">모의 반려</button>' : ""}${doc ? `<h3>모의 처리 이력</h3><ol>${doc.history.map((entry) => `<li>${esc(entry.action)} — ${esc(entry.note)}</li>`).join("")}</ol>` : ""}</section></div><div class="card"><h2>A4 출력 예시</h2><p>저장된 가상 문서만 인쇄합니다. 편집 중인 초안과 사진 파일은 포함하지 않습니다. 브라우저 인쇄 설정에서 A4와 배율을 확인하세요. 법적 증빙·실제 승인서가 아닙니다.</p><button id="approval-print" ${doc ? "" : "disabled"}>가상 문서 인쇄</button></div>${doc ? printDocument(doc) : "<p>초안을 저장하면 A4 예시가 표시됩니다.</p>"}</section>`;
}
function printDocument(doc: DemoDocument) {
  return `<article class="approval-print" aria-label="가상 A4 문서"><p class="demo-watermark">가상자료 · 모의 결재 · 실제 업무/증빙 사용 금지</p><h2>${doc.kind} (체험용)</h2><h3>${esc(doc.title)}</h3><p>${esc(doc.id)} / 버전 ${doc.revision} / ${esc(doc.date)}</p><p>작성: 가상 작성자 · 검토: 가상 원장 · 모의 상태: ${doc.status}</p>${doc.kind === "지출품의" ? `<p>가상 품의 금액: ${doc.amount.toLocaleString("ko-KR")}원 · 결제 기능 없음</p>` : "<p>가상 강사 · 가상 참여자 A/B/C</p>"}<h3>${doc.kind === "지출품의" ? "목적·내역" : "활동 내용"}</h3><p class="approval-text">${esc(doc.body)}</p>${doc.kind === "교육일지" ? `<h3>관찰 기록</h3><p class="approval-text">${esc(doc.observation)}</p><div class="demo-photo">사진 배치 예시 · 실제 사진 없음<br>업로드/촬영/개인정보 수집 미지원</div>` : ""}<p>최근 모의 처리: ${esc(doc.history.at(-1)?.action ?? "")} / ${esc(doc.history.at(-1)?.note ?? "")}</p><footer>교육일지 사진 보관·접근 동의·실제 결재선·전자서명은 별도 설계 예정입니다. 이 출력물은 가상 체험입니다.</footer></article>`;
}
export function bindApprovalDemo(render: () => void) {
  const refresh = () => {
    render();
    document.querySelector<HTMLElement>("#approval-notice")?.focus();
  };
  const report = (error: unknown) => {
    message =
      error instanceof Error ? error.message : "가상 처리에 실패했습니다.";
    const notice = document.querySelector("#approval-notice");
    if (notice) notice.textContent = message;
  };
  document.querySelector<HTMLSelectElement>("#approval-role")!.onchange = (
    event,
  ) => {
    role = (event.target as HTMLSelectElement).value as DemoRole;
    message = "체험 화면만 바뀌었습니다. 실제 로그인 권한과 무관합니다.";
    refresh();
  };
  document.querySelectorAll<HTMLButtonElement>("[data-demo-select]").forEach(
    (button) =>
      (button.onclick = () => {
        selectedId = button.dataset.demoSelect!;
        message =
          "저장된 가상 문서를 선택했습니다. 저장하지 않은 편집은 목록/역할 전환 시 사라집니다.";
        refresh();
      }),
  );
  document.querySelectorAll<HTMLButtonElement>("[data-demo-new]").forEach(
    (button) =>
      (button.onclick = () => {
        if (role !== "작성자 체험") return;
        selectedId = "";
        newKind = button.dataset.demoNew as DemoKind;
        message = "실제 정보 없이 가상 예시만 작성하세요.";
        refresh();
      }),
  );
  const form = document.querySelector<HTMLFormElement>("#approval-form");
  if (form)
    form.onsubmit = (event) => {
      event.preventDefault();
      if (!form.isConnected) return;
      const values = new FormData(form),
        doc = selected();
      try {
        const saved = saveDemoDraft(
          doc,
          {
            kind: doc?.kind ?? newKind,
            title: String(values.get("title")),
            date: String(values.get("date")),
            body: String(values.get("body")),
            amount: Number(values.get("amount") ?? 0),
            observation: String(values.get("observation") ?? ""),
          },
          role,
          `SIM-${String(documents.length + 1).padStart(3, "0")}`,
        );
        documents = doc
          ? documents.map((item) => (item.id === doc.id ? saved : item))
          : [...documents, saved];
        selectedId = saved.id;
        message =
          "가상 초안을 이 페이지 메모리에만 저장했습니다. 새로고침하면 사라집니다.";
        refresh();
      } catch (error) {
        report(error);
      }
    };
  const doc = selected();
  const action = (type: "제출" | "승인" | "반려") => {
    if (!doc) return;
    try {
      const current = selected()!;
      const changed = actOnDemo(
        current,
        type,
        role,
        doc.revision,
        document.querySelector<HTMLTextAreaElement>("#approval-note")?.value ??
          "",
      );
      documents = documents.map((item) =>
        item.id === changed.id ? changed : item,
      );
      message = `모의 ${type} 완료. 실제 요청·승인·금전 결제는 실행되지 않았습니다.`;
      refresh();
    } catch (error) {
      report(error);
    }
  };
  const submit = document.querySelector<HTMLButtonElement>("#approval-submit");
  if (submit)
    submit.onclick = () => {
      if (
        form &&
        Array.from(form.elements).some(
          (element) =>
            (element instanceof HTMLInputElement ||
              element instanceof HTMLTextAreaElement) &&
            element.value !== element.defaultValue,
        )
      ) {
        message =
          "편집한 내용이 있습니다. 먼저 가상 초안을 저장한 뒤 제출하세요.";
        report(new Error(message));
        return;
      }
      action("제출");
    };
  document
    .querySelectorAll<HTMLButtonElement>("[data-demo-decision]")
    .forEach(
      (button) =>
        (button.onclick = () =>
          action(button.dataset.demoDecision as "승인" | "반려")),
    );
  document.querySelector<HTMLButtonElement>("#approval-print")!.onclick =
    () => {
      if (selected()) window.print();
    };
}
