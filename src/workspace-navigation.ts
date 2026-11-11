import { practicalAreas, areaFor, isWorkflowPage, workflowView, practicalHome, topicPages } from "./practical-workspace";
import type { State } from "./model";
import { workstreams } from "./workstream-overview";
const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
export const departments = [
  {
    id: "control",
    name: "전체 관리",
    icon: "▦",
    home: "관리 업무실",
    description: "진행 현황 · 결정할 일",
    children: ["책임자 대시보드", "결정사항"],
    areas: ["management"],
    keywords: ["사업 방향", "현황", "결정"],
  },
  {
    id: "develop",
    name: "공동개발",
    icon: "⌘",
    home: "개발 업무실",
    description: "담당 작업 · 로드맵 · 의견",
    children: ["AI 공동개발 시작", "사업 설계 · start.md", "로드맵", "작업 보드", "제안·검수"],
    areas: ["collaboration", "security"],
    keywords: ["공동", "기반", "DB", "권한"],
  },
  {
    id: "approval",
    name: "전자결재",
    icon: "✓",
    home: "결재 업무실",
    description: "지출품의 · 승인 흐름 설계",
    children: ["전자결재 체험"],
    areas: ["approval"],
    keywords: ["승인", "품의", "결재"],
  },
  {
    id: "education",
    name: "교육기록",
    icon: "▤",
    home: "교육 업무실",
    description: "실제 문서 · 보관함 · 편집",
    children: ["교육일지 작업실", "샘플 검토"],
    areas: ["journal"],
    keywords: ["교육일지", "사진", "A4"],
  },
  {
    id: "inventory",
    name: "물품관리",
    icon: "▣",
    home: "물품 업무실",
    description: "바코드 · 재고 후속 계획",
    children: [],
    areas: ["inventory"],
    keywords: ["바코드", "물품", "입고", "배부"],
  },
  {
    id: "participate",
    name: "참여 안내",
    icon: "◎",
    home: "참여 업무실",
    description: "분야 선택 · 역할 · 참여법",
    children: ["설명회 · 참여 분야", "분야별 공동개발"],
    areas: ["accessibility", "participants", "schedule", "records"],
    keywords: ["안내", "검수"],
  },
] as const;
export function departmentFor(page: string) {
  return departments.find(
    (d) => d.home === page || (d.children as readonly string[]).includes(page),
  );
}
export const workspacePages = [...new Set([
  "내 계정", "계정 생성", "프로젝트 권한 안내", "안내", "학사일정", "월간 계획표",
  "공동 교육일지 DEV", // 이전 링크 호환용. 기본 메뉴에는 노출하지 않습니다.
  ...practicalAreas.flatMap(area => [area.home, ...area.children]),
  ...Object.keys(topicPages),
  ...departments.flatMap(department => [department.home, ...department.children]),
])];
export function workspaceNavigation(page: string): string {
 const area = areaFor(page);
 const academic = `<section class="nav-department practical-nav area-academic"><button class="department-name" data-go="학사일정">▦ 학사 일정</button>${["학사일정", "월간 계획표"].map(p => `<button class="department-child" data-go="${p}" ${page === p ? 'aria-current="page"' : ''}>${p}</button>`).join("")}</section>`;
 const group = (dev:boolean) => practicalAreas.filter(a=>(a.id==='development')===dev).map(a=>`<section class="nav-department practical-nav area-${a.id} ${area?.id===a.id?'is-active-area':''}"><button class="department-name" data-go="${a.home}" ${page===a.home?'aria-current="page"':area?.id===a.id?'aria-current="location"':''}><span aria-hidden="true">${a.icon}</span>${a.name}</button>${a.children.map(child=>`<button class="department-child" aria-label="${child}" data-go="${child}" ${page===child?'aria-current="page"':''}>${child}${['전자결재 체험','분야별 공동개발'].includes(child)?'<small>가상 시연</small>':''}</button>`).join('')}</section>`).join('');
 return `<aside class="workspace-sidebar"><button class="workspace-home" aria-label="업무 시작" data-go="안내" ${page==='안내'?'aria-current="page"':''}>⌂ 업무 홈</button><p class="nav-caption">문서 작업 · 업무 흐름</p><nav aria-label="실무 업무 메뉴">${academic}${group(false)}</nav><p class="nav-caption nav-development-label">개발 협업 · 실무 운영과 별도</p><nav aria-label="개발 협업 메뉴">${group(true)}</nav></aside><div class="mobile-workspace-nav"><label for="workspace-route">업무 영역·메뉴<select id="workspace-route"><option value="안내" ${page==='안내'?'selected':''}>⌂ 업무 홈</option><optgroup label="학사 일정">${["학사일정", "월간 계획표"].map(p=>`<option value="${p}" ${page===p?'selected':''}>${p}</option>`).join('')}</optgroup>${practicalAreas.map(a=>`<optgroup label="${a.id==='development'?'개발 협업 · ':''}${a.name}">${[a.home,...a.children].map(p=>`<option value="${p}" ${page===p?'selected':''}>${p===a.home?a.name:p}</option>`).join('')}</optgroup>`).join('')}${['내 계정','계정 생성','프로젝트 권한 안내'].includes(page)?`<optgroup label="계정"><option value="${page}" selected>${page}</option></optgroup>`:''}</select></label><button type="button" id="workspace-go">선택한 메뉴로 이동</button></div>`;
}
export function workspaceStart(
  state: State,
  shared: boolean,
  loaded: boolean,
  role: string,
): string {
  return practicalHome(state, shared, loaded, role);
}

export function departmentWorkspace(
  page: string,
  state: State,
  shared: boolean,
  loaded: boolean,
): string {
  if (isWorkflowPage(page)) return workflowView(page, state, shared, loaded, typeof window === "undefined" ? "" : window.location.hash);
  const d = departmentFor(page);
  if (!d) return "";
  const visible = !shared || loaded;
  const tasks = visible
    ? state.tasks.filter((t) => d.keywords.some((k) => t.title.includes(k)))
    : [];
  const actions: Record<
    string,
    { page: string; label: string; hint: string }[]
  > = {
    control: [
      {
        page: "책임자 대시보드",
        label: "전체 진행 현황",
        hint: "공용 작업·막힘 확인",
      },
      {
        page: "결정사항",
        label: "결정 요청 확인",
        hint: "기존 결정사항 확인·처리",
      },
    ],
    develop: [
      {
        page: "작업 보드",
        label: "담당 작업 찾기",
        hint: "담당자 표기로 필터",
      },
      {
        page: "로드맵",
        label: "계획·상태 수정",
        hint: "권한 있는 기존 작업 편집",
      },
      {
        page: "제안·검수",
        label: "의견·답변 확인",
        hint: "교육일지 샘플의 공유 의견",
      },
    ],
    approval: [
      {
        page: "전자결재 체험",
        label: "결재 흐름 체험",
        hint: "가상자료만 · 저장/승인 효력 없음",
      },
    ],
    education: [
      {
        page: "교육일지 작업실",
        label: "실제 문서 보관함·편집기",
        hint: "HWP·HWPX·PDF를 열고 수정본 저장",
      },
      {
        page: "샘플 검토",
        label: "교육일지 화면 검토",
        hint: "가상 화면 위치를 골라 의견 작성",
      },
      {
        page: "제안·검수",
        label: "검토 의견 확인",
        hint: "기존 공유 의견·답변·검수",
      },
    ],
    inventory: [],
    participate: [
      {
        page: "설명회 · 참여 분야",
        label: "전체 분야·지원 안내",
        hint: "관심 분야와 가능한 역할 찾기",
      },
      {
        page: "분야별 공동개발",
        label: "역할별 협업 흐름 체험",
        hint: "가상 시연 · 실제 배정 아님",
      },
    ],
  };
  return `<section class="department-workspace dept-${d.id}"><header class="department-heading"><span class="department-icon" aria-hidden="true">${d.icon}</span><div><p class="eyebrow">${d.id === "inventory" ? "후속 계획" : d.id === "approval" || d.id === "education" ? "1차 개발 분야" : "공동제작"}</p><h1>${d.name} 업무실</h1><p>${d.description}</p></div></header><h2>바로 진행하기</h2><div class="department-actions">${actions[d.id].map((a) => `<button class="area-action" data-go="${a.page}"><strong>${a.label} →</strong><small>${a.hint}</small></button>`).join("") || '<p class="callout">현재는 범위·흐름을 정하는 단계입니다. 실제 물품 등록·스캔·재고 저장 기능은 아직 없습니다.</p>'}</div><div class="department-columns"><section><h2>관련 개발 작업</h2><p class="subtle">${shared ? "현재 프로젝트 공용 작업" : "가상 체험 작업"} · 제목 기준 참고 연결, 정식 분야 배정 아님</p>${!visible ? '<p class="empty-state">로그인·프로젝트 확인 후 작업을 불러옵니다.</p>' : tasks.length ? `<ul class="compact-task-list">${tasks.map((t) => `<li><button data-open-task="${esc(t.id)}"><strong>${esc(t.title)}</strong><span>${esc(t.owner)} · ${esc(t.status)}</span>${t.blocked ? `<small>막힘: ${esc(t.blocked)}</small>` : ""}<small>작업실 열기 →</small></button></li>`).join("")}</ul>` : '<p class="empty-state">제목 기준 관련 작업이 없습니다. 전체 로드맵에서 확인해 주세요.</p>'}<button data-go="로드맵">전체 작업에서 찾기</button></section><aside class="department-guide"><h2>이 분야의 진행 방법</h2>${workstreams
    .filter((a) => (d.areas as readonly string[]).includes(a.id))
    .map(
      (a) =>
        `<details class="context-help"><summary>${esc(a.title)} · ${a.scope}</summary><p>${esc(a.purpose)}</p><ol>${a.steps.map((step) => `<li>${esc(step)}</li>`).join("")}</ol><p><strong>결과물:</strong> ${esc(a.deliverables)}</p><p><strong>초보 참여:</strong> ${esc(a.beginner)}</p><p>${esc(a.boundary)}</p></details>`,
    )
    .join(
      "",
    )}<details class="context-help"><summary>결과물·배포·지원 안내</summary><p>결과물 제출함과 자동 배포 연결은 준비 중입니다. 지원 의사는 전체 관리자에게 전달하며 이 화면이 지원을 접수하거나 권한을 부여하지 않습니다.</p><button data-go="설명회 · 참여 분야">상세 참여 안내 열기</button></details></aside></div></section>`;
}
