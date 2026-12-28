import "./journal-manager-guide.css";
import type { JournalSnapshot } from "./journal-model";

type Role = "teacher" | "manager" | "overview" | "flex";
type Rights = Pick<JournalSnapshot, "canReview" | "canApprove" | "canAssignManagers">;

// Decorative illustrations only. The ordered list carries the complete instructions.
const drawings = {
  date: `<rect x="9" y="14" width="46" height="42" rx="8" fill="#91ccc1"/>
    <rect x="9" y="11" width="46" height="42" rx="8" fill="#fff" stroke="#138370" stroke-width="2"/>
    <path fill="#14977f" d="M9 24v-5q0-8 8-8h30q8 0 8 8v5z"/>
    <path d="M21 7v10 M43 7v10" stroke="#145749" stroke-width="5"/>
    <path d="M19 33h2m10 0h2m10 0h2M19 43h2m10 0h2" stroke="#89bcb2" stroke-width="5"/>
    <circle cx="45" cy="44" r="11" fill="#ffd078"/><path d="m40 44 3 3 6-7" stroke="#7f440b" stroke-width="3"/>`,
  write: `<rect x="11" y="9" width="38" height="48" rx="6" fill="#a6cede"/>
    <rect x="11" y="6" width="38" height="48" rx="6" fill="#fff" stroke="#5485ad" stroke-width="2"/>
    <path d="M20 19h20M20 28h14M20 37h8" stroke="#8fb5da" stroke-width="3"/>
    <g transform="rotate(38 43 36)"><rect x="37" y="13" width="12" height="34" rx="3" fill="#ffb340"/>
    <path d="M37 23h12v-7q0-4-4-4h-4q-4 0-4 4z" fill="#ec7560"/>
    <path d="M37 46h12l-6 12z" fill="#ffdcaf"/><path d="M40 52h6l-3 6z" fill="#324c6b"/></g>`,
  save: `<path d="M9 19q0-6 6-6h11l5 6h17q6 0 6 6v24H9z" fill="#d58423"/>
    <rect x="17" y="7" width="30" height="39" rx="4" fill="#fff" stroke="#dba358" stroke-width="2"/>
    <path d="M24 16h16m-16 7h9" stroke="#dfb47f" stroke-width="3"/>
    <path d="M6 30h52l-3 20q-1 5-6 5H15q-5 0-6-5z" fill="#f9b542"/>
    <path d="M6 30h52l-3 17q-1 5-6 5H15q-5 0-6-5z" fill="#ffd278"/>
    <circle cx="44" cy="46" r="12" fill="#09836b"/><path d="m38 46 4 4 8-9" stroke="white" stroke-width="3"/>`,
  send: `<path d="m5 29 53-20-16 48-12-15-10 9 2-14z" fill="#087969"/>
    <path d="m5 29 53-20-36 28z" fill="#57c8aa"/><path d="M58 9 42 54 26 37z" fill="#1d9d84"/>
    <path d="m22 37 36-28-32 28-6 14z" fill="#d2f3ee"/>
    <path d="m5 49 7-6m-2 13 5-4" stroke="#51aa9b" stroke-width="3"/>`,
  check: `<rect x="9" y="9" width="35" height="44" rx="6" fill="#fff" stroke="#5081a7" stroke-width="2"/>
    <rect x="17" y="6" width="19" height="8" rx="3" fill="#5186b5"/>
    <path d="M17 22h19m-19 8h11m-11 8h6" stroke="#95bdd6" stroke-width="3"/>
    <path d="m45 44 11 11" stroke="#244e76" stroke-width="7"/>
    <circle cx="38" cy="36" r="13" stroke="#457aa2" stroke-width="4" fill="#e4f4ff"/>
    <path d="m32 36 4 4 8-9" stroke="#157468" stroke-width="3"/>`,
  approve: `<path d="M18 35 14 58l12-7 7 7 4-20M46 35l4 23-12-7-7 7-4-20" fill="#ec9e25"/>
    <circle cx="32" cy="26" r="22" fill="#087563"/><circle cx="32" cy="24" r="21" fill="#2ab294"/>
    <circle cx="32" cy="24" r="16" stroke="#9de6d3" stroke-width="2"/>
    <path d="m23 24 6 6 12-13" stroke="#fff" stroke-width="5"/>`,
};

type Step = [keyof typeof drawings, string, string];
type Guide = {
  summary: string;
  steps: Step[];
  tips: [string, string][];
  more: [string, string][];
};

const activity = "특강·교육보조·자원봉사는 <b>특강·활동 일지</b>에 수업명과 날짜, 시간을 직접 적어요. 사진은 넣지 않아요. 정규 수업의 제출 알림과 통계에서는 제외해요.";
const teacher: Guide = {
  summary: "한 강씩 쓰고 ‘저장하고 제출’을 한 번만 눌러요.",
  steps: [
    ["date", "수업 고르기", "내 시간표에서 선택"],
    ["write", "일지 쓰기", "주제와 활동 내용"],
    ["send", "저장하고 제출", "이 강의만 보내기"],
    ["check", "제출 확인", "내 일지 목록"],
  ],
  tips: [
    ["수업을 마치면", "수업 날짜와 회차를 확인해요. 사진은 필요할 때만 넣어도 돼요."],
    ["이어서 쓰려면", "덜 쓴 일지는 <b>임시저장</b>해요. <b>내 일지 목록</b>에서 이어 쓸 수 있어요."],
    ["보완 요청이 오면", "알림에서 <b>일지 열기</b>를 눌러요. 메모를 보고 주황색 칸을 고친 뒤 <b>수정하고 다시 제출</b>을 눌러요."],
  ],
  more: [
    ["수업 날짜가 다르거나 같은 날 일지가 있어요", "매주 하는 수업은 선택한 주의 날짜가 먼저 보여요. 실제 수업일을 확인해요. 기존 일지를 다시 저장하면 그 강의 글과 사진이 바뀌어요."],
    ["제출한 일지와 제출률은 어디서 보나요?", "<b>내 일지 목록</b>에서 확인해요. <b>내 제출 현황</b>은 오늘까지 수업일이 정해진 강의만 세요. 보완 요청을 받은 일지는 다시 내야 제출한 건수에 들어가요."],
    ["시간표에 수업이 없어요", "정규 수업이 빠졌다면 교육팀에 알려 주세요. " + activity],
  ],
};

const flex: Guide = {
  summary: "특강이나 활동을 한 번 마칠 때마다 일지를 한 건씩 써요.",
  steps: [
    ["date", "활동 확인", "수업명과 날짜·시간"],
    ["write", "일지 쓰기", "주제와 활동 내용"],
    ["send", "저장하고 제출", "한 번에 보내기"],
    ["check", "제출 확인", "내 활동 일지"],
  ],
  tips: [
    ["처음 쓸 때", "<b>새 일지 작성</b>을 눌러요. 활동 구분을 확인하고 실제 시작 시각과 종료 시각을 적어요."],
    ["다 썼을 때", "주제와 내용을 적고 <b>저장하고 제출</b>을 눌러요. 덜 썼거나 수업일 전이면 <b>임시저장</b>해요."],
    ["보완할 때", "목록에서 <b>보완 요청</b>이 표시된 일지를 열어요. 메모에 따라 주황색 칸을 고치고 <b>수정하고 다시 제출</b>을 눌러요."],
  ],
  more: [
    ["이미 쓴 일지가 있어요", "수업명과 날짜, 시작 시각이 같다면 <b>기존 일지 열기</b>를 눌러 이어 쓰세요. 이 일지에는 사진을 넣지 않아요."],
  ],
};

function staffGuide(overview: boolean, rights: Partial<Rights>): Guide {
  const review = !overview && rights.canReview;
  const guide: Guide = {
    summary: overview ? "강사별로 일지를 어디까지 제출했는지 확인해요." : "강사가 한 강씩 제출하면 담당자가 확인하고 승인자가 마무리해요.",
    steps: [
      ["write", "일지 작성", "강사가 수업을 기록"],
      ["send", "저장하고 제출", "한 강씩 보내기"],
      ["check", "검토", "담당자가 내용 확인"],
      ["approve", "최종 승인", "승인자가 마무리"],
    ],
    tips: [
      ["강사별 진행 현황", "<b>전체 제출 현황</b>에서 강사 이름을 누르면 미작성·보완 요청을 먼저 볼 수 있어요. 숫자를 누르면 해당 일지만 보여요."],
      ["일지 찾기", review
        ? "<b>전체 제출 현황</b>에서 <b>내 담당 → 검토 대기</b>를 고르거나 알림에서 <b>일지 열기</b>를 눌러요."
        : "<b>전체 제출 현황</b>에서 강사나 과목을 찾아요. <b>미제출</b>을 누르면 아직 내지 않은 일지를 볼 수 있어요."],
      [review ? "검토하기" : "상태 읽기", review
        ? "날짜와 수업 내용이 맞으면 <b>검토 완료</b>를 눌러요. 수정이 필요하면 <b>보완 요청</b>을 눌러 고칠 칸을 고르고 메모를 적어 보내세요."
        : "<b>검토 대기</b>는 강사가 제출한 상태예요. <b>보완 요청</b>은 강사가 고쳐서 다시 내야 해요."],
      ["마무리", !overview && rights.canApprove
        ? "<b>검토 완료</b> 목록에서 <b>승인 검토</b>로 열어 내용을 확인하고 <b>최종 승인</b>을 눌러요."
        : "<b>검토 완료</b> 뒤 승인자가 최종 승인해요. <b>승인 완료</b>가 표시되면 끝이에요."],
    ],
    more: [],
  };
  if (!overview) {
    guide.more.push(
      ["담당자 지정 기준", `<p>${rights.canAssignManagers
        ? "<b>강사별 담당자</b>에서 <b>담당자 지정</b> 또는 <b>담당자 변경</b>을 눌러요. 한 명을 선택하고 <b>담당자 저장</b>을 눌러요."
        : "강사마다 한 명씩 지정해요. <b>강사 명부</b>에서 담당자를 확인하고 배정 권한이 있는 관리자에게 변경을 요청하세요."}</p>
        <p>교육일지 메뉴를 쓸 수 있는 같은 기관의 인증된 활성 직원 중 교육팀장·교육팀·행정팀·보조인력이 대상이에요. 별도로 허용된 교육팀장은 전체관리자 권한을 유지한 채 지정할 수 있어요.</p>
        <p><b>교육과정·시간표</b>와 <b>기초자료 연결·교육일지</b>를 모두 볼 수 있고 한 곳 이상에서 수정·등록할 수 있어야 해요. 알림만 받으려고 시간표 수정 권한을 추가하지 마세요.</p>`],
      ["제출 알림은 누가 받나요?", "강사가 제출하거나 다시 내면 지정된 담당자 한 명만 받아요. 담당자가 바뀌면 대기 중인 알림도 옮겨 가요. <b>전체 제출 현황</b>에서 <b>내 담당</b>을 고르면 맡은 강사만 볼 수 있어요. 미지정 건은 알림이 없어요. 원장과 부원장은 모든 강사의 제출 현황을 볼 수 있어요."],
      ["검토 버튼이 없거나 사진이 안 보여요", "담당자와 제출 상태를 확인해요. 직접 저장하거나 대신 제출한 일지는 다른 검토자에게 부탁하세요. 사진은 선택 사항이에요. 첨부한 사진이 안 열리면 <b>사진 다시 불러오기</b>를 눌러요."],
      ["특강·활동 일지는 어디서 보나요?", activity + " 검토 권한이 있다면 같은 탭의 <b>검토 대기</b>에서 확인해요."],
    );
  }
  guide.more.push(["통계 보고서 인쇄하기", "<b>교육 통계·인쇄</b>에서 학기와 교육 분야를 고르고 <b>보고서 인쇄</b>를 눌러요. 보고서 제목과 의견은 이 화면에서만 유지돼요."]);
  return guide;
}

// Display static help without querying the roster or disturbing the open draft.
export function bindJournalGuide(root: HTMLElement, role: Role, rights: Partial<Rights> = {}) {
  const trigger = root.querySelector<HTMLButtonElement>("[data-journal-guide]");
  if (!trigger) return;
  trigger.onclick = () => {
    if (root.querySelector("dialog.jg-guide")) return;
    const guide = role === "teacher" ? teacher : role === "flex" ? flex : staffGuide(role === "overview", rights);
    const dialog = document.createElement("dialog");
    dialog.className = "jg-guide";
    dialog.dataset.role = role;
    dialog.setAttribute("aria-labelledby", "jg-title");
    dialog.setAttribute("aria-describedby", "jg-intro");
    dialog.innerHTML = `<header>
      <h2 id="jg-title">교육일지 사용법</h2>
      <button type="button" aria-label="가이드 닫기" autofocus>닫기</button>
    </header>
    <div class="jg-body" tabindex="0" role="region" aria-label="교육일지 순서와 도움말">
      <p id="jg-intro">${guide.summary}</p>
      <ol class="jg-steps" aria-label="진행 순서">
        ${guide.steps.map(([icon, title, hint], index) => `<li>
          <svg viewBox="0 0 64 64" width="64" height="64" aria-hidden="true" fill="none" stroke-linecap="round" stroke-linejoin="round">${drawings[icon]}</svg>
          <h3><span aria-hidden="true">${index + 1}</span>${title}</h3>
          <p>${hint}</p>
        </li>`).join("")}
      </ol>
      <dl class="jg-tips">${guide.tips.map(([label, body]) => `<div><dt>${label}</dt><dd>${body}</dd></div>`).join("")}</dl>
      ${guide.more.map(([label, body]) => `<details><summary>${label}</summary><div>${body}</div></details>`).join("")}
    </div>`;
    trigger.closest(".jw-frame")!.append(dialog);
    dialog.querySelector("button")!.onclick = () => dialog.close();
    dialog.onclose = () => {
      dialog.remove();
      if (trigger.isConnected) trigger.focus({preventScroll:true});
    };
    dialog.showModal();
  };
}
