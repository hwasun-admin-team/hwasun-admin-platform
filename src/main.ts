import { RoadmapSheetWorkspace } from "./roadmap-sheet";
import { mountAssessmentMaterials } from "./assessment-materials";
import { mountEducationReview } from "./education-review";
import { mountBehaviorObservation } from "./behavior-observation";
import { mountCounselingJournal } from "./counseling-journal";
import { mountTeacherSupportSummaries } from "./counseling-outcome";
import { mountLearnerCard } from "./learner-card";
import { mountInitialCounseling } from "./initial-counseling";
import { mountConsentManagement } from "./consent-management";
import { mountRegistrationManagement } from "./registration-management";
import { mountWaitlistManagement } from "./waitlist-management";
import { mountWaitlist } from "./waitlist-application";
import { staffHelpNotifications } from "./staff-workflow-help-notifications";
import { MealsWorkspace } from "./meals-workspace";
import { InstructorPaymentWorkspace } from "./instructor-payment-workspace";
import { InstructorVaultRepository } from "./instructor-vault-repository";
import { academicRecognitionView } from "./academic-recognition";
import { EvaluationWorkspace } from "./evaluation-workspace";
import { UpdateHistoryWorkspace, updateHistoryPage } from "./update-history";
import { MeetingWorkspace } from "./meeting-workspace";
import { OfficialDraftWorkspace } from "./official-draft-workspace";
import { SupabaseOfficialDraftRepository } from "./official-draft-repository";
import { mountEducationSupportPlan } from "./education-support-plan";
import { AttendancePlan } from "./attendance-plan";
import { mountAttendanceSession } from "./attendance-session-panel";
import { sourcePrograms as journalSourcePrograms } from "./operations-model";
import { HrWorkspace } from './hr-workspace';
import { SupabaseHrRepository } from './hr-repository';
import { CommonStaffDutyWorkspace } from "./common-staff-duty-workspace";
import { staffDutyArchiveHref, staffDutyPage, staffDutyScope } from "./staff-duty-access";
import { StaffWorkspace as StaffDirectoryWorkspace } from "./staff-workspace";
import { AccountPasswordWorkspace } from "./account-password-workspace";
import { SupabaseAccountPasswordRepository } from "./account-password-repository";
import { MIN_PASSWORD_LENGTH, validateNewPassword } from "./password-policy";
import { readSignupProfileMetadata, signupProfileMetadata, validateSignupProfile } from "./signup-profile";
import { bindSignupPhone } from "./signup-phone";
import { closeAuthGuidance, showAuthGuidance, type AuthGuidanceStage, dismissSignupValidation, showSignupValidation, signupProfileFields, type SignupProfileDraft } from "./signup-form-view";
import { AccessAlert, isAccountEntryPage } from "./pending-observer";
import { SupabaseStaffDirectoryRepository } from "./staff-directory-repository";
import { OperationsController } from "./operations-controller";
import { PeopleController } from "./people-controller";
import { SupabasePeopleRepository } from "./people-repository";
import { PeopleWorkspace } from "./people-workspace";
import { AccountAccessController } from "./account-access-controller";
import { AccountCenter } from "./account-center";
import { AccountReviewWorkspace, accountReviewView } from "./account-review-workspace";
import { accountChangeHistoryView, mountAccountChangeHistory } from "./account-change-history";
import { PageRequestWorkspace } from "./page-request-workspace";
import { rolePageRoleLabels } from "./role-page-access-types";
import { VerifiedAccessRPC, SupabaseAccountAccessRepository, SupabasePeopleLifecycleRepository } from "./account-access-repository";
import { PeopleLifecycleController } from "./people-lifecycle-controller";
import { AccountEntryWorkspace, AccountAccessWorkspace, TeacherProgramsWorkspace } from "./account-access-workspace";
import { OrganizationWorkspace } from "./organization-workspace";
import { OperatorAccessController } from "./operator-access-controller";
import { SupabaseOperatorAccessRepository } from "./operator-access-repository";
import { OperatorAccessWorkspace } from "./operator-access-workspace";
import { accessRouteAllowed, fullAccessPermissions, isCommonDocumentPage } from "./account-routing";
import type { AccessPermissions } from "./account-access-types";
import { SupabaseOperationsRepository } from "./operations-repository";
import { EducationOperationsWorkspace } from "./operations-education";
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SmartInventoryWorkspace } from "./smart-inventory-workspace";
import { createStaffWorkflowApi } from "./staff-workflow-api";
import { createStaffWorkflowFilesApi } from "./staff-workflow-files-api";
import { SmartInventoryController } from "./smart-inventory-controller";
import { SupabaseSmartInventoryRepository } from "./smart-inventory-repository";
import { BrowserReceiptOCR } from "./receipt-ocr";
import { createInventoryEvidenceReader, createInventoryRegionReader } from "./inventory-evidence-reader";
import "./operations-education.css";
import "./operations-inventory.css";
import { FoundationIntake } from "./foundation-intake";
import "./foundation-intake.css";
import { FoundationLibrary } from "./foundation-library";
import "./foundation-library.css";
import { SupabaseFoundationRepository } from "./foundation-cloud-repository";
import { LeaveWorkspace } from "./leave-workspace";
import { formatLeaveDays, leaveBalance } from "./leave-model";
import { seoulToday as dashboardLeaveToday } from "./directory-presentation";
import { SupabaseLeaveRepository } from "./leave-cloud-repository";
import "./leave-workspace.css";
import { foundationContextView } from "./foundation-context";
import { foundationPolicyView } from "./foundation-policy";
import { foundationBundleById } from "./foundation-catalog";
import "./foundation-context.css";
import { accessEntryView, bindEntryGuide } from "./access-entry";
import "./access-entry.css";
import { requiresLoginEntry } from "./release-access";
import { readCalendar, saveCalendarEvent, saveHolidayCorrection, watchCalendarRefresh, type InstitutionEvent } from "./institution-calendar-data";
import type { HolidayData } from "./shared-duty-business-days";
import { validDate } from "./academic-schedule";
import { AcademicScheduleWorkspace, isSchedulePage, scheduleWorkspaceView, type AcademicCalendarSource } from "./academic-schedule-ui";
import { areaFor, areaTabs, isWorkflowPage } from "./practical-workspace";
import { developmentStart } from "./development-start";
import { foundationView, startIdFromHash } from "./project-foundation";
import { decisionView } from "./decision-view";
import { clearConfirmedDraft } from "./draft-lifecycle";
import { DraftRecovery } from "./draft-recovery";
import { syncStatus } from "./sync-status";
import { emptyFeedbackFilters, filterFeedback } from "./feedback-filter";
import { ControlLock } from "./control-lock";
import { ownerDashboard, feedbackDescription } from "./owner-dashboard";
import { OpinionDrafts } from "./opinion-drafts";
import { emptyTaskFilters, filterTasks } from "./task-filter";
import { TaskDrafts } from "./task-drafts";
import { pageAccessException, personallyGrantedPage, policyShowsPage, rolePageView, sharedTablesForPage } from "./role-page-navigation";
import { RolePageAccessController } from "./role-page-access-controller";
import { SupabaseRolePageAccessRepository } from "./role-page-access-repository";
import { RolePageAccessWorkspace } from "./role-page-access-workspace";
import type { RolePageAccessSnapshot } from "./role-page-access-types";
import { normalizeLegacyInventoryUrl, normalizeScheduleUrl, pageFromUrl, pageUrl as workspacePageUrl } from "./workspace-route";
import { requestedInventoryTab, inventoryAddress, inventoryTabNames } from "./inventory-navigation";
import { mobileBackStack } from "./mobile-back-stack";
import { inventoryQuickScanHref } from "./inventory-quick-scan";
import {
  departmentWorkspace,
  departmentFor,
  workspacePages,
} from "./workspace-navigation";
import { workstreamOverview } from "./workstream-overview";
import {
  projectRoadmap,
  taskWorkroom,
  roadmapBranches,
} from "./project-roadmap";
import { roleLabel, ownAccountLabel } from "./account-labels";
import { readRememberedEmail, saveRememberedEmail } from "./login-preferences";
import { workstreamView, bindWorkstreams } from "./workstream-ui";
import "./style.css";
import "./administration.css";
import "./counseling-workspace.css";
import "./administration-dashboard.css";
import "./mobile-shortcuts.css";
import { clearStatusToast, syncShellNotice } from "./status-toast";
import { observeStatusToasts } from "./status-toast-observer";
import "./update-history.css";
import "./disclosure.css";
import { administrationDashboard, monthPreview } from "./administration-home";
import { personalSettingsPage, pageDataRequirement } from "./personal-page-scope";
import { administrationScreen, bindAdministrationScreen } from "./administration-screen";
import { formDestinations, formRoutes, formsPage, workFormsHref } from "./work-forms-links";
import { screenGuide } from "./work-forms-guides";
import type { LedgerKind } from "./office-ledger-model";
import "./work-forms-link.css";
import { navigationCatalog, findScreen, groupForPage, groups } from "./administration-catalog";
import { administrationNavigation, administrationTopbar, administrationTabs,
  administrationMobileNavigation, mobileMenuButton, administrationVisible, administrationBusinessVisible,
  administrationAccessNotice, bindAdministrationShell, businessHomePages,
  businessRoleNames, roleForDashboard, type AdministrationContext } from "./administration-shell";
import { navigationArt } from "./admin-navigation-art";
import type { BusinessRole, StaffFocus } from "./business-access";
import { approvalDemoView, bindApprovalDemo } from "./approval-ui";
import { JournalWorkspace } from "./journal-workspace";
import { DocumentWorkroom, isDocumentPage } from "./document-workroom";
import { SupabaseDocumentCloudRepository } from "./document-cloud-repository";
import { budgetWorkspaceView, bindBudgetWorkspace } from "./budget-workspace-ui";
import { timetableView, bindTimetable, hasUnsavedTimetable } from "./timetable-ui";
import { curriculumView, bindCurriculum, hasUnsavedCurriculum } from "./curriculum-ui";
import { releaseInspectorView, bindReleaseInspector } from "./release-inspector";
import { bindPrivacyNotice, privacyFooterView } from "./privacy-notice";
import { authCallbackContext, confirmationProblem } from "./auth-callback";
import { signupLinkResult, type SignupLinkResult } from "./signup-link";
import { confirmationRecoveryView } from "./confirmation-recovery";
import { inboxGuidance, resendGuidance, resendPanel, resendControls, secondsBeforeResend, signupRedirect, updateResendTimer, waitBeforeResend } from "./signup-confirmation";
import { logoutInterrupted, logoutScreen, markLogoutInterrupted } from "./logout-screen";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import {
  addFeedback,
  previewVersion,
  seed,
  statuses,
  targets,
  type State,
  type Status,
} from "./model";
import { BrowserRepository, type PortalRepository } from "./repository";
import {
  AccessUnavailable,
  EmailConfirmationRequired,
  AccessRetryable,
  AccessRecheckRequired,
  RevisionConflict,
  configuredClient,
  SupabaseRepository,
} from "./supabase-repository";
import type { Command } from "./commands";
// Production must never fall back to the local role-switching demo.
const collaborationPreview = import.meta.env.VITE_COLLABORATION_PREVIEW === "true";
const cloudMode =
  import.meta.env.PROD || import.meta.env.VITE_DATA_MODE === "supabase";
const callback = authCallbackContext(window.location.href);
const operationalInventory = cloudMode && !collaborationPreview;
const initialWorkspaceHref = normalizeScheduleUrl(normalizeLegacyInventoryUrl(callback.cleanHref, operationalInventory));
const pageUrl = (href: string, page: string) => workspacePageUrl(href, page, operationalInventory);
let authInitializing = true;
let confirmationScreen: SignupLinkResult | null = signupLinkResult;
let resendOnly = false;
let cloud: SupabaseRepository | undefined,
  connectionError = "",
  connected = false;
if (cloudMode)
  try {
    cloud = new SupabaseRepository(
      configuredClient(
        import.meta.env.VITE_SUPABASE_URL ?? "",
        import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? "",
      ),
    );
  } catch (error) {
    connectionError = (error as Error).message;
  }

const app = document.querySelector<HTMLDivElement>("#app")!;
observeStatusToasts(document);
app.classList.add("admin-app");
mobileBackStack.start();
let routeSearchDraft: string | null = null;
function rememberRouteSearch(event: Event) {
  if (event.target instanceof HTMLInputElement && event.target.id === "admin-menu-search") routeSearchDraft = event.target.value;
}
app.addEventListener("focusin", rememberRouteSearch);
app.addEventListener("input", rememberRouteSearch);
let taskDrafts = new TaskDrafts();
let opinionDrafts = new OpinionDrafts();
const draftRecovery = new DraftRecovery<{
  tasks: TaskDrafts;
  opinions: OpinionDrafts;
}>();
let verifiedDraftScope = { user: "", project: "" };
const mutationControls = new ControlLock();
let taskFilters = emptyTaskFilters();
let feedbackFilters = emptyFeedbackFilters();
let loadingData = false;
let lastLoadedAt: number | null = null;
const repository: PortalRepository =
  cloud ??
  new BrowserRepository({
    getItem: (key) => localStorage.getItem(key),
    setItem: (key, value) => localStorage.setItem(key, value),
  });
const emptyState = (): State => ({
  schemaVersion: 1,
  tasks: [],
  feedback: [],
  decisions: [],
  phases: [],
  replies: [],
  reviews: [],
});
let state: State = cloudMode ? emptyState() : structuredClone(seed),
  tab = pageFromUrl(initialWorkspaceHref),
  notice = "",
  selected = "",
  identity = "검수 참여자",
  writable = !cloudMode,
  busy = false;
const guestArchiveNotice = "공동 보관함은 로그인 후 확인할 수 있습니다. 실제 문서는 문서 작업실에서 열고 편집·다운로드할 수 있습니다.";
const checkingMembershipNotice = "로그인한 계정의 회원 권한을 확인합니다.";
const confirmedMembershipNotice = "현재 프로젝트의 접근 권한을 확인했습니다.";
let pendingWorkspacePage = "";
let previewBusinessRole: BusinessRole = roleForDashboard(tab) || "director";
let previewStaffFocus: StaffFocus = "education";
let renderedAdministrationContext = "";
let renderedAccountMode = "legacy";
const tabs = [
  "안내",
  "설명회 · 참여 분야",
  "로드맵",
  "작업 보드",
  "샘플 검토",
  "제안·검수",
  "결정사항",
  "책임자 대시보드",
  "전자결재 체험",
  "분야별 공동개발",
];
const escape = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
const options = (value: string, items: readonly string[]) =>
  items
    .map(
      (s) => `<option ${s === value ? "selected" : ""}>${escape(s)}</option>`,
    )
    .join("");
const badge = (s: string) =>
  `<span class="badge ${s === "완료" ? "done" : ""}">${escape(s)}</span>`;
const phases = () => roadmapBranches(state).map((branch) => branch.name);
let openTaskId = "";
function intro(role?: BusinessRole) {
  if (cloudMode && !authUserId) return accessEntry(false);
  const context = administrationContext();
  return administrationDashboard(role ?? context.role, { canReviewAccounts: connected && cloud?.role === "coordinator" && !!currentPagePolicy()?.canManage && withinBusinessScope("사용자·권한"), staffFocus: context.staffFocus, preview: !context.verified, connected, authenticated: !!authUserId, showInventoryScan: canOpenInventoryScan(), pageVisible: page => canOpenPage(page) && (page !== "학사일정" || withinBusinessScope(page)), operations: connected && canOpenPage("시간표") && currentPermissions()?.programs.read && operations.state().phase === "ready" ? operations.state().snapshot : null, canReadAttendance: canOpenPage("출결") && !!currentPermissions()?.learners.read && !!currentPermissions()?.enrollments.read });
}
function roadmap() {
  const phaseNames = phases();
  return `<div id="roadmap-sheet-root"></div><div class="rs-tree"><h1>프로젝트 나무 · 작업 로드맵</h1><p>큰 가지는 분야·단계, 작은 가지는 실제 작업입니다. 작업실에서 계획을 저장하면 이 나무와 대시보드에 같은 값이 반영됩니다.</p>${projectRoadmap(state, cloudMode, connected)}<h2>작업실 · 계획 편집</h2><p>전체 관리자·개발 담당자는 기존 공용 계획을 수정할 수 있습니다. 분야 추가와 팀별 담당 지정은 위의 A4 업무 배분표에서 진행하세요.</p>${state.tasks.map((task) => taskWorkroom(task, phaseNames, task.id === openTaskId, writable && (!cloudMode || ["coordinator", "developer"].includes(cloud?.role || "")))).join("")}</div>`;
}
function board() {
  const filtered = filterTasks(state.tasks, taskFilters);
  const visible = new Set(filtered.map((t) => t.id));
  const choices = (values: readonly string[], selected: string) =>
    values
      .map(
        (v) =>
          `<option value="${escape(v)}" ${selected === v ? "selected" : ""}>${escape(v)}</option>`,
      )
      .join("");
  return `<h1>담당자별 작업 보드</h1><p>작업을 찾고, 막힌 일을 먼저 확인하세요. 담당자 표기는 계정 연결·접근권한과 별개입니다.</p>
  <form id="task-filters" class="task-filters" role="search" aria-label="공용 작업 찾기">
  <label class="task-search">작업 검색<input id="task-query" type="search" maxlength="100" placeholder="제목 · 담당자 · 단계 · 막힌 사안" value="${escape(taskFilters.query)}"></label>
  <label>담당자 표기로 찾기<select id="owner-filter"><option value="">전체 담당자</option>${choices([...new Set(state.tasks.map((t) => t.owner))], taskFilters.owner)}</select></label>
  <label>개발 단계<select id="phase-filter"><option value="">전체 단계</option>${choices([...new Set(state.tasks.map((t) => t.phase))], taskFilters.phase)}</select></label>
  <label>작업 상태<select id="status-filter"><option value="">전체 상태</option>${choices(statuses, taskFilters.status)}</select></label>
  <label class="check-label"><input id="unfinished-task-filter" type="checkbox" ${taskFilters.unfinishedOnly ? "checked" : ""}> 진행 중 작업만</label><label class="check-label"><input id="blocked-filter" type="checkbox" ${taskFilters.blockedOnly ? "checked" : ""}> 막힌 작업만</label>
  <label>보기 방식<select id="board-layout"><option value="board" ${taskFilters.layout === "board" ? "selected" : ""}>상태별 보드</option><option value="list" ${taskFilters.layout === "list" ? "selected" : ""}>간결한 목록</option></select></label>
  <button id="reset-task-filters" type="button">검색 조건 지우기</button></form>
  <p id="task-results" role="status" aria-live="polite">${filtered.length}개 표시 / 전체 ${state.tasks.length}개 작업</p>
  <p id="task-no-results" class="empty-state" ${filtered.length ? "hidden" : ""}>${state.tasks.length ? "조건에 맞는 작업이 없습니다. 검색 조건을 지워 다시 확인하세요." : cloudMode && !connected ? "프로젝트 로그인·연결 후 공용 작업을 확인할 수 있습니다." : "등록된 작업이 없습니다."}</p>
  <div class="board ${taskFilters.layout === "list" ? "task-list" : ""}">${statuses
    .map(
      (status) =>
        `<section data-task-status="${status}" ${(taskFilters.status && taskFilters.status !== status) || (taskFilters.layout === "list" && !filtered.some((t) => t.status === status)) ? "hidden" : ""}><h2>${status} <small data-board-count>${filtered.filter((t) => t.status === status).length}</small></h2>${state.tasks
          .filter((t) => t.status === status)
          .map(
            (t) =>
              `<article class="card work" data-task-card="${escape(t.id)}" data-owner="${escape(t.owner)}" ${visible.has(t.id) ? "" : "hidden"}><small>${escape(t.id)} · ${escape(t.phase)}</small><h3>${escape(t.title)}</h3><p>${escape(t.owner)}</p>${t.blocked ? `<p class="warning">막힘: ${escape(t.blocked)}</p>` : ""}<button data-open-task="${escape(t.id)}">작업실 열기</button></article>`,
          )
          .join("")}</section>`,
    )
    .join("")}</div>`;
}

function sample() {
  return `<h1>교육일지 샘플 검토</h1><p>전부 허구인 예시입니다. 의견을 남길 영역을 선택하세요. 실제 교육생 정보·사진은 입력하지 마세요.</p><div class="sample-layout"><article class="paper"><header><span class="eyebrow">화순장애인평생교육원 · 가상 수업</span><h2>교육 활동 일지</h2><p>화면 버전 ${previewVersion} · page: lesson</p></header>${Object.entries(
    targets,
  )
    .map(
      ([id, title], i) =>
        `<button class="target ${selected === id ? "selected" : ""}" data-target="${id}" id="${id}" aria-pressed="${selected === id}"><span class="target-title">${title}<small>이 위치에 의견 남기기 +</small></span><span>${["2026. 11. 03. · 가상 강사 가온<br>생활 속 색 찾기 / 가상 참여자 A, B, C", "색 카드를 골라 주변 사물과 짝을 지어 보았습니다. 각자의 속도로 참여했습니다.", "참여 과정에서 좋아한 활동과 다음 시간에 필요한 도움을 쉬운 문장으로 적습니다."][i]}</span></button>`,
    )
    .join(
      "",
    )}</article><aside class="card feedback-form"><h2>이 위치에 의견 남기기</h2>${cloudMode && !writable ? "<p class=callout>공용 프로젝트의 참여 권한을 확인한 뒤 의견을 작성할 수 있습니다. 연결을 다시 확인해 주세요.</p>" : ""}${opinionDrafts.opinionCount ? `<p class="draft-notice">작성 중인 의견 ${opinionDrafts.opinionCount}곳 · 같은 위치를 다시 선택하면 초안을 이어 쓸 수 있습니다. 이 창을 닫거나 새로고침하면 사라집니다.</p>` : ""}${selected ? `<form id="feedback-form"><p class="callout">${targets[selected]}<br><small>${selected} · ${previewVersion}</small></p><label>종류<select name="kind">${options("제안", ["제안", "오류", "검수"])}</select></label><label>의견<textarea name="description" required maxlength="1000" rows="5" placeholder="어떤 점이 불편한가요? 어떻게 바뀌면 좋을까요?"></textarea></label><p>작성자: ${escape(identity)}</p><button type="submit" class="primary">의견 등록</button> <button type="button" id="cancel">작성 닫기 (초안 유지)</button> <button type="button" id="discard-opinion">이 위치 초안 지우기</button></form>` : "<p>왼쪽의 기본정보, 활동 내용, 관찰 기록 중 하나를 선택해 주세요. 키보드 Tab과 Enter로도 선택할 수 있습니다.</p>"}</aside></div>`;
}
function feedback() {
  const visible = new Set(
    filterFeedback(state.feedback, feedbackFilters).map((f) => f.id),
  );
  const choices = (values: string[], current: string) =>
    values
      .map(
        (value) =>
          `<option value="${escape(value)}" ${value === current ? "selected" : ""}>${escape(value)}</option>`,
      )
      .join("");
  return `<h1>제안 · 오류 · 검수</h1><p>접수 → 검토 → 개발 → 검수 → 완료. ${cloudMode ? "상태 변경은 총괄/개발자, 결정은 총괄만 가능합니다. 검수 결과는 별도 이력으로 남습니다." : "아래 상태 변경은 권한 검증이 없는 체험 기능입니다."}</p>
  <section class="task-filters" aria-label="의견 찾기">
  <label class="task-search">의견 검색<input id="feedback-query" type="search" maxlength="100" placeholder="의견 · 작성자 · 위치 · 버전" value="${escape(feedbackFilters.query)}"></label>
  <label>처리 상태<select id="feedback-state-filter"><option value="">전체 상태</option>${choices([...statuses], feedbackFilters.status)}</select></label>
  <label>의견 종류<select id="feedback-kind-filter"><option value="">전체 종류</option>${choices([...new Set(state.feedback.map((f) => f.kind))], feedbackFilters.kind)}</select></label>
  <label>접수 화면 버전<select id="feedback-version-filter"><option value="">전체 버전</option>${choices([...new Set(state.feedback.map((f) => f.version))], feedbackFilters.version)}</select></label>
  <label class="check-label"><input id="feedback-unfinished" type="checkbox" ${feedbackFilters.unfinishedOnly ? "checked" : ""}> 미완료 의견만</label>
  <button id="reset-feedback-filters" type="button">조건 초기화</button></section>
  <p id="feedback-count" tabindex="-1" role="status">${visible.size} / ${state.feedback.length}개 의견</p>
  <p id="feedback-empty" ${visible.size || !state.feedback.length ? "hidden" : ""}>조건에 맞는 의견이 없습니다. 조건을 바꾸거나 초기화해 주세요.</p>${
    state.feedback.length
      ? state.feedback
          .map(
            (
              f,
            ) => `<article class="card" data-feedback-card="${escape(f.id)}" tabindex="-1" ${visible.has(f.id) ? "" : "hidden"}><div class="row">${badge(f.status)}<span>${escape(f.kind)} · ${escape(f.author)}</span></div>${feedbackDescription(f.description)}<p><small>의견 ID: ${escape(f.id)}</small></p><p>${escape(f.page)} / ${escape(f.target)} / ${escape(f.version)}</p>${f.version !== previewVersion ? '<p class="warning">이전 화면의 의견입니다. 현재 화면과 다시 비교해 주세요.</p>' : ""}<p><small>${escape(f.createdAt)}</small></p><label>처리 상태<select data-feedback-status="${escape(f.id)}">${options(f.status, statuses)}</select></label><button data-feedback-target="${escape(f.target)}">현재 샘플의 이 위치 보기</button><button data-verify="${escape(f.id)}" data-result="통과">현재 버전 재확인: 통과</button><button data-verify="${escape(f.id)}" data-result="수정 필요">현재 버전 재확인: 수정 필요</button>${f.result ? `<p>검수 결과: ${escape(f.result)} · ${escape(f.verifiedVersion ?? "")}</p>` : ""}
${(state.reviews ?? [])
  .filter((r) => r.feedbackId === f.id)
  .map(
    (r) =>
      `<p>검수 이력: ${escape(r.version)} · ${escape(r.result)} · ${escape(r.createdAt)}</p>`,
  )
  .join("")}
${(state.replies ?? [])
  .filter((r) => r.feedbackId === f.id)
  .map((r) => `<p>답변 (${escape(r.author)}): ${escape(r.body)}</p>`)
  .join("")}
<form data-reply="${escape(f.id)}"><label>답변<textarea name="body" required maxlength="1000"></textarea></label><button type="submit">답변 등록</button></form></article>`,
          )
          .join("")
      : "<p>접수된 의견이 없습니다.</p>"
  }`;
}
function decisions() {
  return decisionView(state.decisions);
}
function dashboard() {
  return ownerDashboard(state, cloudMode, connected);
}
// A wrapper also catches browsers that deny access to window.localStorage itself.
const emailStorage = {
  getItem: (key: string) => window.localStorage.getItem(key),
  setItem: (key: string, value: string) =>
    window.localStorage.setItem(key, value),
  removeItem: (key: string) => window.localStorage.removeItem(key),
};
let authEmail = readRememberedEmail(emailStorage);
let rememberEmail = !!authEmail;
let signupDraft: (SignupProfileDraft & { email: string }) | undefined;
let sendingConfirmation = false;
let closingSession = false;
let logoutFailed = !!cloud && logoutInterrupted();
const sessionShielded = () => closingSession || logoutFailed;
let authBusy = false,
  authUserId = "",
  viewGeneration = 0;
const journalPage = "교육일지 작업실";
const journalAllowed = (page: string) => !!cloud && connected && authUserId === cloud.userId && canOpenPage(page) && withinBusinessScope(page);
const journal = new JournalWorkspace(page => { if (journalAllowed(page)) void navigateWorkspace(page); }, journalAllowed);
const documents = new DocumentWorkroom(cloud ? new SupabaseDocumentCloudRepository(cloud.client) : null, () => {
  cloud?.invalidate();
  clearPrivateView();
  notice = "공동 보관함의 접근 권한을 확인하지 못해 문서를 닫았습니다. 로그인과 프로젝트 참여 권한을 확인해 주세요.";
  render();
}, page => navigateWorkspace(page), () => {
  const scope = operations.selectedScope, state = operations.state();
  const canReadJournal = ["coordinator", "developer"].includes(cloud?.role || "") && !!currentPermissions()?.programs.read;
  const verified = connected && canReadJournal && scope?.userId === cloud?.userId && scope?.projectId === cloud?.projectId && state.phase === "ready" && !!state.snapshot;
  // A temporary ledger recheck hides programs without changing draft ownership.
  // Document disconnect still clears drafts on actor/project changes or access loss.
  const draftScope = cloudMode && cloud?.userId && cloud.projectId && state.phase !== "denied" && (!connected || canReadJournal) ? `${cloud.userId}:${cloud.projectId}` : "nonpersonal-layout-preview";
  return { key: draftScope, preview: !verified,
    programs: verified ? state.snapshot!.programs : collaborationPreview || !cloudMode ? journalSourcePrograms().map((data, index) => ({ id: data.sourceId || `provided-${index}`, data })) : [],
    canPrint: verified && accountAccess.state().phase === "ready" && accountAccess.state().actorId === cloud?.userId && !!accountAccess.state().entry?.projects.some(project=>project.id===cloud?.projectId && project.canManage),
    canManagePhotos: collaborationPreview || !cloudMode || verified && !!currentPermissions()?.documents.write && cloud?.role === "coordinator" };
});
const hrWorkspace = new HrWorkspace(cloud ? new SupabaseHrRepository(cloud.client) : null);
const staffDirectoryWorkspace = new StaffDirectoryWorkspace(cloud ? new SupabaseStaffDirectoryRepository(cloud.client) : null);
const accountCenter = new AccountCenter();
const accountPasswordWorkspace = new AccountPasswordWorkspace(
  cloud ? new SupabaseAccountPasswordRepository(cloud.client, import.meta.env.VITE_SUPABASE_URL ?? "", import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? "") : null,
  {
    actorId: () => authUserId,
    onProfile: profile => {
      if (!cloud || profile.actorId !== authUserId || cloud.userId !== authUserId) return;
      cloud.userEmail = profile.email;
      accountCenter.reflect(profile);
    },
    canStart: () => !!authUserId && !authBusy && !logoutFailed,
    onBusyChange: busy => { authBusy = busy; render(); },
  },
);
const commonStaffDuty = new CommonStaffDutyWorkspace(cloud?.client ?? null);
const stageNotifications = staffHelpNotifications();
const isStaffDutyPage = (page = tab) => page === staffDutyPage;
const isStaffDirectoryPage = (page = tab) => page === "직원·업무분장";
const isHrPage = (page = tab) => ["출장·복무", "출장·여비"].includes(page);
const academicSchedule = new AcademicScheduleWorkspace();
const leavePage = "연차·복무";
const leaveWorkspace = new LeaveWorkspace(cloud ? new SupabaseLeaveRepository(cloud.client) : null, () => {
  leaveWorkspace.disconnect();
  notice = "연차 자료의 접근 권한을 확인하지 못했습니다. 계정과 프로젝트 참여를 다시 확인해 주세요.";
  showNotice();
}, page => { void navigateWorkspace(page); });
const foundationPage = "기초자료 연결";
const foundationIntake = new FoundationIntake();
const foundationLibrary = new FoundationLibrary(cloud ? new SupabaseFoundationRepository(cloud.client) : null, () => {
  clearPrivateView();
  notice = "기초자료 보관함의 접근 권한을 확인하지 못해 자료를 닫았습니다. 계정과 프로젝트 권한을 확인해 주세요.";
  render();
});
const rolePages = new RolePageAccessController(cloud ? new SupabaseRolePageAccessRepository(cloud.client) : null);
const pageRequests = new PageRequestWorkspace(cloud?.client ?? null, rolePages);
const pageSettingsWorkspace = new RolePageAccessWorkspace(rolePages, userId => accountManagementWorkspace.focusAccount(userId));
let projectWorkspacesReady = false;
let appliedPageSettings = "";
let loadedTables = "";
let lastVerifiedPages: RolePageAccessSnapshot | null = null;
let navigationSequence = 0;
let checkingNavigation = 0;
let activeProjectReload: Promise<void> | null = null;
function currentPagePolicy(): RolePageAccessSnapshot | null | undefined {
  if (!cloud || !authUserId || !connected) return undefined;
  const project = cloud.projectId || (loadingData || saving ? verifiedDraftScope.project : "");
  return lastVerifiedPages?.actorId === authUserId && lastVerifiedPages.projectId === project &&
    lastVerifiedPages.workScope === cloud.accountAccess?.workScope ? lastVerifiedPages : null;
}
function currentStaffDutyScope() {
  const policy = currentPagePolicy();
  const scope = connected && cloud && authUserId === cloud.userId ? staffDutyScope({
    userId: cloud.userId, projectId: cloud.projectId, mode: cloud.accountAccess?.mode,
    approvedVolunteer: cloud.approvedVolunteer, legacyRole: cloud.role, businessRole: cloud.businessAccess?.role,
  }, policy) : null;
  return scope && policy ? { ...scope, pageRole: policy.role, canManage: policy.canManage, canViewTeam: policy.role === "education-lead",
    canUseForms: (policy.canManage || cloud?.accountAccess?.mode === "staff") &&
      policyShowsPage(policy, formsPage) && !!currentPermissions()?.documents.read } : null;
}
// Both navigation checks can ask for currentStaffDutyScope themselves. Resolve
// menu choices only at the workspace boundary, after this actor is verified.
function currentStaffDutyWorkspaceScope(status = rolePages.state()) {
  const scope = currentStaffDutyScope();
  if (!scope || status.phase !== "ready" || status.snapshot?.actorId !== scope.userId ||
      status.snapshot.projectId !== scope.projectId || status.snapshot.revision !== currentPagePolicy()?.revision) return null;
  const allowedMenuKeys = groups.filter(group => group.section === "work" && group.key !== "dashboard" &&
    group.pages.some(page => canOpenPage(page) && withinBusinessScope(page))).map(group => group.key);
  return { ...scope, allowedMenuKeys };
}
function syncStageNotifications() {
  const scope = currentStaffDutyScope();
  if (!scope || !cloud) { stageNotifications.clear(); return; }
  const revision = currentPagePolicy()?.revision ?? 0;
  stageNotifications.bind(cloud.client, scope, () => {
    const latest = currentStaffDutyScope();
    return latest?.userId === scope.userId && latest.projectId === scope.projectId && (currentPagePolicy()?.revision ?? 0) === revision;
  }, revision);
}
function canOpenPage(page: string) {
  const inventory = cloud?.accountAccess?.permissions.inventory;
  if (page === libraryPage && inventory?.receive && !inventory.read) return false;
  return isStaffDutyPage(page) ? !!currentStaffDutyScope() : policyShowsPage(currentPagePolicy(), page);
}
function withinBusinessScope(page: string): boolean {
  if (isStaffDutyPage(page)) return !!currentStaffDutyScope();
  if (page === "학사일정" && currentStaffDutyScope() && canOpenPage(page)) return true;
  if (page === "알림" && currentStaffDutyScope() && canOpenPage(page)) return true;
  if (!cloud || !connected) return true;
  const policy = currentPagePolicy();
  if (page === "회의 관리" && personallyGrantedPage(policy, page)) return false;
  if (pageAccessException(policy, page)) {
    if ((isManagementPage(page) || isOrganizationPage(page)) && !policy?.canManage) return false;
    if (cloud.accountAccess?.permissions.documents.read) {
      if (page === "공유자료") return true;
      if (page === "기안하기" && cloud.accountAccess.mode === "staff" && policy?.role !== "volunteer" && !cloud.approvedVolunteer) return true;
    }
  }
  if (cloud.accountAccess) return accessRouteAllowed(cloud.accountAccess, page, cloud.approvedVolunteer || currentPagePolicy()?.role === "volunteer");
  if (isManagementPage(page) || isOrganizationPage(page)) return cloud.role === "coordinator";
  const screen = findScreen(page);
  return !screen || !cloud.businessAccess || administrationBusinessVisible(screen, administrationContext());
}
const accountAccess = new AccountAccessController(cloud ? new SupabaseAccountAccessRepository(cloud.client) : null);
const accessAlert = new AccessAlert();
const accountEntryWorkspace = new AccountEntryWorkspace(accountAccess,
  () => cloud?.userId && cloud.userId === accountAccess.state().actorId ? cloud.signupProfile : null,
  {
    rpc: cloud ? new VerifiedAccessRPC(cloud.client) : null,
    connected: () => connected,
    onLinked: actor => {
      if (!cloud || actor !== authUserId || actor !== cloud.userId || connected) return;
      notice = "";
      void reload();
    },
    bindWait: (actor, button, requestId) => {
      if (!cloud || actor !== authUserId || actor !== cloud.userId || connected) return;
      accessAlert.select(requestId);
      accessAlert.bind();
      void accessAlert.restore(cloud.client, actor);
      button.onclick = () => {
        if (button.isConnected && cloud && actor === authUserId && actor === cloud.userId && !connected)
          void accessAlert.send(cloud.client, actor);
      };
    },
  });
const teacherProgramsWorkspace = new TeacherProgramsWorkspace(accountAccess, () => journalAllowed(journalPage));
const operations = new OperationsController(cloud ? new SupabaseOperationsRepository(cloud.client) : null);
const smartInventory: SmartInventoryController = new SmartInventoryController(
  cloud ? new SupabaseSmartInventoryRepository(cloud.client) : null, undefined, () => inventoryOperations.needsFocusAccessCheck,
);
operations.subscribe(() => documents.refreshJournalContext());
const attendancePlan = new AttendancePlan(() => { const state=operations.state(); return state.phase==="ready" && currentPermissions()?.learners.read && currentPermissions()?.enrollments.read ? state.snapshot : null; }, (host, snapshot, programId) => mountAttendanceSession(host, snapshot, programId, () => cloud && connected && !isTeacherAccount() && currentPermissions()?.enrollments.read && currentPermissions()?.learners.read ? { client: cloud.client, projectId: cloud.projectId, userId: cloud.userId } : null));
const people = new PeopleController(cloud ? new SupabasePeopleRepository(cloud.client) : null, async scope => {
  if (!connected || cloud?.userId !== scope.userId || cloud.projectId !== scope.projectId || operations.selectedScope?.userId !== scope.userId || operations.selectedScope?.projectId !== scope.projectId) return;
  if (!await operations.refresh()) throw new Error("인물 정보는 저장했습니다. 연결 원장은 새로고침해 다시 확인해 주세요.");
});
const peopleLifecycle = new PeopleLifecycleController(cloud ? new SupabasePeopleLifecycleRepository(cloud.client) : null, async scope => {
  if (!connected || cloud?.userId !== scope.userId || cloud.projectId !== scope.projectId) return;
  await Promise.all([people.refresh(), operations.refresh(), accountAccess.refresh()]);
});
const accountManagementWorkspace = new AccountAccessWorkspace(accountAccess, { operations, people, rolePages,
  async testAlert(projectId, expectedActor) {
    if (!cloud || !connected || cloud.userId !== expectedActor || cloud.projectId !== projectId) return "denied";
    const { data, error } = await cloud.client.functions.invoke("access-alert", {
      body: { check: true, projectId, expectedActor },
    });
    return error ? "unavailable" : data?.status ?? "unconfirmed";
  },
});
const accountReview = new AccountReviewWorkspace(cloud ? new VerifiedAccessRPC(cloud.client) : null, rolePages, accountAccess, accountManagementWorkspace, pageRequests);
const operatorAccess = new OperatorAccessController(cloud ? new SupabaseOperatorAccessRepository(cloud.client) : null, async scope => {
  if (!cloud || cloud.userId !== scope.userId || cloud.projectId !== scope.projectId) return;
  await accountAccess.refresh();
});
const operatorWorkspace = new OperatorAccessWorkspace(operatorAccess);
function currentPermissions(): AccessPermissions | null {
  if (!cloud || !connected) return null;
  return cloud.accountAccess?.permissions ?? fullAccessPermissions();
}
function hasInventoryWorkspaceAccess() {
  const page = "구매·물품";
  const inventory = currentPermissions()?.inventory;
  return canOpenPage(page) && withinBusinessScope(page) && !!(inventory?.read || inventory?.receive);
}
let formsSession: { key:string; root:Root; host:HTMLElement; refresh?:()=>void } | null = null;
function documentAccess(page: string) {
  const policy = currentPagePolicy();
  if (!cloud || !connected || sessionShielded() || !authUserId || cloud.userId !== authUserId || !policy ||
      verifiedDraftScope.user !== authUserId || verifiedDraftScope.project !== cloud.projectId ||
      (!policy.canManage && cloud.accountAccess?.mode !== "staff") ||
      policy.workScope || policy.role === "instructor" || policy.role === "volunteer" || cloud.approvedVolunteer ||
      isTeacherAccount() || !currentPermissions()?.documents.read || !canOpenPage(page) || !withinBusinessScope(page)) return null;
  return { userId: authUserId, projectId: cloud.projectId, key: policySignature(policy) };
}
function formsAccess() { return documentAccess(formsPage); }
type LedgerSession = {
  key:string; root:Root; host:HTMLElement; refresh?:()=>void;
  pending?:()=>boolean; leave?:()=>boolean;
};
let ledgerSession: LedgerSession | null = null;
function ledgerAccess() {
  const screen = findScreen(tab);
  const kind:LedgerKind|undefined = screen?.id === "DOC-02" ? "official" :
    screen?.id === "OPS-04" ? "safety" : screen?.id === "OPS-05" ? "volunteer" : undefined;
  if (!kind || !screen) return null;
  const scope = documentAccess(tab);
  if (!scope) return null;
  const forms = !!formsAccess();
  const write = !!currentPermissions()?.documents.write;
  const canDraft = kind === "official" && canOpenPage("기안하기") && withinBusinessScope("기안하기");
  const canAssign = !!currentPagePolicy()?.canManage;
  const prepare = kind==="safety" && !pageOnlyGrant(tab) && canOpenPage(foundationPage);
  return {scope, kind, screenId:screen.id, forms, write, canDraft, canAssign,
    prepareSafety:prepare ? async()=>{
      if (!canOpenPage(foundationPage) || pageOnlyGrant(tab)) return;
      await navigateWorkspace(foundationPage);
      if (tab === foundationPage) foundationIntake.setBundle("operations");
    }:undefined,
    key:JSON.stringify([scope.key,kind,forms,write,canDraft,canAssign,prepare])};
}
function closeLedger() {
  const previous = ledgerSession;
  ledgerSession = null;
  previous?.root.unmount();
}
function mountLedger(host: HTMLElement) {
  const access = ledgerAccess();
  if (!access || !cloud || loadingData) return;
  const client = cloud.client;
  const session:LedgerSession = {key:access.key,root:createRoot(host),host};
  ledgerSession = session;
  const active = () => ledgerSession === session && host.isConnected && ledgerAccess()?.key === session.key;
  void import("./office-ledger").then(({OfficeLedger})=>{
    if (!active()) return;
    const extra = findScreen(access.kind === "official" ? "DOC-05" : access.kind === "safety" ? "OPS-03" : "");
    const related = extra && canOpenPage(extra.page) && withinBusinessScope(extra.page) ? {title:extra.title,href:extra.route}:undefined;
    session.root.render(createElement(OfficeLedger,{...access, client, active, related,
      register:(refresh:()=>void,pending:()=>boolean,leave:()=>boolean)=>{Object.assign(session,{refresh,pending,leave});}}));
  }).catch(()=>{
    if(active()) host.textContent = "업무대장을 불러오지 못했습니다. 연결을 확인하고 새로고침해 주세요.";
  });
}
function closeForms() {
  const current = formsSession;
  formsSession = null;
  current?.root.unmount();
}
function mountForms(host:HTMLElement) {
  const scope = formsAccess();
  if (!scope || !cloud || loadingData || tab !== formsPage) return;
  const client = cloud.client;
  const session: NonNullable<typeof formsSession> = {key:scope.key,root:createRoot(host),host};
  formsSession = session;
  const active = () => session === formsSession && host.isConnected && tab === formsPage && formsAccess()?.key === session.key;
  void import("./work-forms").then(({ WorkForms }) => {
    if (!active()) return;
    const destinations = formDestinations(page => canOpenPage(page) && withinBusinessScope(page));
    session.root.render(createElement(WorkForms, {client, scope, active, destinations,
      foundationAllowed:canOpenPage(foundationPage) && withinBusinessScope(foundationPage),
      onRefresh: (callback:()=>void) => {session.refresh = callback;} }));
  }).catch(() => {
    if (active()) host.textContent = "서식함을 열 수 없습니다. 새로고침 후 다시 시도해 주세요.";
  });
}
function relatedFormsShortcut() {
  const screen = findScreen(tab);
  if (!screen || !Object.hasOwn(formRoutes, screen.id) || isStaffDutyPage() || ledgerAccess() || !formsAccess() ||
      !canOpenPage(tab) || !withinBusinessScope(tab) || loadingData) return "";
  const guide = screenGuide(screen.id);
  const shortcut = `<a href="${escape(workFormsHref(screen.id))}" target="_blank" rel="noopener" aria-label="${escape(screen.title)} 관련 서식 새 창에서 열기"><span aria-hidden="true">📂</span> 관련 서식 <b>${formRoutes[screen.id].length}</b><span aria-hidden="true">↗</span></a>`;
  if (!guide || screen.id === "APR-01") return `<div class="work-forms-bridge">${shortcut}</div>`;
  const sources: Record<string,string[]> = {
    "OPS-01":["EDU-08"], "OPS-02":["EDU-11"], "OPS-04":["OPS-03"], "DEV-04":["DEV-02","DEV-05"],
    "EVAL-01":["EDU-05","EDU-06"], "EVAL-03":["DUTY-01","DOC-05"], "EVAL-04":["EVAL-03"],
    "DOC-02":["DOC-05"], "DOC-04":["DOC-02","DOC-05"], "HR-03":["EDU-08"],
    "FIN-03":["OPS-03"], "FIN-04":["FIN-05"], "FIN-06":["FIN-04"], "SET-04":["DEV-05"]
  };
  const more = (sources[screen.id] ?? []).map(id => {
    const other = findScreen(id);
    if (!other || !canOpenPage(other.page) || !withinBusinessScope(other.page)) return "";
    const archive = id === "DUTY-01";
    return `<a href="${escape(archive ? staffDutyArchiveHref : other.route)}" target="_blank" rel="noopener">${escape(archive ? "공유 업무 보관함" : other.title)} ↗</a>`;
  }).join("");
  return `<section class="work-forms-bridge wf-context" aria-label="관련 서식과 확인 자료"><div><strong>${escape(guide.title)}</strong>
    <p>먼저 확인할 자료 · ${escape(guide.source)}</p><details><summary>검토 순서와 전달 방법</summary>
    <ol>${guide.checks.map(text=>`<li>${escape(text)}</li>`).join("")}</ol><p>${escape(guide.next)}</p></details></div>
    <div>${shortcut}${more}</div></section>`;
}
const libraryPage = "도서관리";
let librarySession: { key: string; root: Root; host: HTMLElement } | null = null;
function libraryAccess() {
  const permissions = currentPermissions();
  if (tab !== libraryPage || !cloud || !connected || loadingData || !authUserId || authUserId !== cloud.userId ||
      verifiedDraftScope.user !== authUserId || verifiedDraftScope.project !== cloud.projectId ||
      isTeacherAccount() || !permissions?.inventory.read || !canOpenPage(libraryPage) || !withinBusinessScope(libraryPage)) return null;
  const canWrite = permissions.inventory.write;
  const canDelete = canWrite && permissions.inventory.delete;
  const scopedTester = currentPagePolicy()?.workScope === "library-inventory";
  const canReadBorrowers = permissions.learners.read || scopedTester;
  const canBorrow = canWrite && canReadBorrowers;
  const canReport = !scopedTester && cloud.role === "coordinator" && !!currentPagePolicy()?.canManage && permissions.learners.read;
  // Clear personal loan data on an account, institution or permission change.
  return { projectId: cloud.projectId, userId: authUserId, canWrite, canDelete, canBorrow, scopedTester, canReport,
    key: [cloud.projectId, authUserId, canWrite, canDelete, canReadBorrowers, scopedTester, canReport].join(":") };
}
function closeLibrary() {
  const session = librarySession;
  librarySession = null;
  session?.root.unmount();
}
function mountLibrary(host: HTMLElement) {
  const access = libraryAccess();
  if (!access || !cloud) {
    host.textContent = loadingData ? "도서대장 접근 권한을 확인하고 있습니다." : "로그인 후 도서대장 열람 권한을 확인해 주세요.";
    return;
  }
  closeLibrary();
  const session = { key: access.key, host, root: createRoot(host) };
  librarySession = session;
  const active = () => librarySession === session && host.isConnected && libraryAccess()?.key === access.key;
  const client = cloud.client;
  const onReadDenied = () => {
    if (!active()) return;
    closeLibrary();
    host.textContent = "도서대장 열람 권한이 변경됐습니다. 내 계정에서 소속과 권한을 확인해 주세요.";
  };
  void import("./library-workspace").then(({ LibraryWorkspace }) => {
    if (active()) session.root.render(createElement(LibraryWorkspace, { ...access, client, active, onReadDenied }));
  }).catch(() => {
    if (active()) host.textContent = "도서관리 화면을 불러오지 못했습니다. 새로고침해 주세요.";
  });
}
function canOpenInventoryScan(): boolean {
  const permissions = currentPermissions();
  return canOpenPage("구매·물품") && !isTeacherAccount() && !!permissions?.inventory.read && permissions.inventory.write &&
    (permissions.learners.read || currentPagePolicy()?.workScope === "library-inventory");
}
function historyScope() {
  if (!cloudMode) return { userId: "preview", projectId: "preview", writer: true };
  if (loadingData || !cloud || !connected || cloud.accountAccess || authUserId !== cloud.userId || !currentPagePolicy() ||
      !canOpenPage(updateHistoryPage) || !withinBusinessScope(updateHistoryPage)) return null;
  return { userId: cloud.userId, projectId: cloud.projectId, writer: ["coordinator", "developer"].includes(cloud.role) };
}
const roadmapSheet = new RoadmapSheetWorkspace();
function sheetScope(){
  if (tab !== "로드맵" || sessionShielded()) return null;
  if (!cloudMode) return {userId:"preview",projectId:"preview"};
  if (!cloud || !connected || loadingData || !authUserId || authUserId!==cloud.userId || !currentPagePolicy() ||
      !canOpenPage(tab) || !withinBusinessScope(tab)) return null;
  return {userId:cloud.userId,projectId:cloud.projectId};
}
const updateHistory = new UpdateHistoryWorkspace(cloud?.client ?? null, !cloudMode, historyScope);
const meetingWorkspace = new MeetingWorkspace(
  () => `${authUserId || "anonymous"}:${connected && cloud ? cloud.projectId : "unconnected"}`,
  () => {
    const documents = currentPermissions()?.documents;
    if (!cloud || !connected || !authUserId || cloud.userId !== authUserId ||
        !documents?.read || isTeacherAccount() || !canOpenPage("회의 관리") || !withinBusinessScope("회의 관리")) return null;
    return { client: cloud.client, userId: cloud.userId, projectId: cloud.projectId, canWrite: documents.write };
  },
);
const officialDraftWorkspace = new OfficialDraftWorkspace(cloud ? new SupabaseOfficialDraftRepository(cloud.client) : null, () => ({
  key: `${authUserId || "anonymous"}:${connected && cloud ? cloud.projectId : "unconnected"}`,
  scope: connected && cloud && currentPermissions()?.documents.read && !isTeacherAccount() ? {userId:cloud.userId,projectId:cloud.projectId} : null,
  canWrite: !!currentPermissions()?.documents.write && !isTeacherAccount(),
}), async scope => {
  if (!cloud) return { author: "", staff: [] };
  const client = cloud.client;
  const [account, directory] = await Promise.allSettled([
    client.auth.getUser(),
    cloud.accountAccess ? Promise.resolve(null) : new SupabaseStaffDirectoryRepository(client).read(scope),
  ]);
  const staff = directory.status === "fulfilled" && directory.value ? directory.value.staff
    .filter(row => !row.archivedAt && row.data.status !== "inactive")
    .map(row => ({ id: row.id, name: row.data.name, position: row.data.position })) : [];
  const user = account.status === "fulfilled" ? account.value.data.user : null;
  const profile = user?.id === scope.userId ? readSignupProfileMetadata(user.user_metadata) : null;
  const match = staff.filter(row => row.name === profile?.name);
  return { author: match.length === 1 ? match[0].name : profile?.name ?? "", staff };
});
const instructorPaymentWorkspace = new InstructorPaymentWorkspace(cloud ? new InstructorVaultRepository(cloud.client) : null, () => ({
 key: (authUserId || 'anonymous') + ':' + (connected && cloud ? cloud.projectId : 'unconnected'),
 scope: connected && cloud && currentPermissions()?.instructors.read && !isTeacherAccount() ? {userId:cloud.userId,projectId:cloud.projectId} : null,
 people: people.state().phase === 'ready' ? people.state().snapshot : null,
 operations: operations.state().phase === 'ready' ? operations.state().snapshot : null,
}), cloud ? new SupabaseDocumentCloudRepository(cloud.client) : null);
const peopleWorkspace = new PeopleWorkspace(people, operations, { lifecycle: peopleLifecycle, permissions: currentPermissions });
const organizationWorkspace = new OrganizationWorkspace({ account: accountAccess, people, operations, lifecycle: peopleLifecycle });
const mealsWorkspace = new MealsWorkspace(cloud ? new SupabaseFoundationRepository(cloud.client) : null,()=>({key:(authUserId||'anonymous')+':'+(connected&&cloud?cloud.projectId:'unconnected'),scope:connected&&cloud&&!cloud.accountAccess&&!isTeacherAccount()?{userId:cloud.userId,projectId:cloud.projectId}:null,canSave:!!currentPermissions()?.documents.write&&!isTeacherAccount(),people:currentPermissions()?.learners.read&&people.state().phase==='ready'?people.state().snapshot:null}));
const operationsEvidence = cloud ? new SupabaseFoundationRepository(cloud.client) : null;
const educationOperations = new EducationOperationsWorkspace(operations, { permissions: currentPermissions,
  preliminaryLearners: projectId => {
    const directory = people.state();
    if (directory.phase !== "ready" || directory.snapshot?.projectId !== projectId) return null;
    return directory.snapshot.people.filter(person => person.kind === "learner" && person.data.status === "active")
      .map(person => ({ id: person.id, name: person.data.name, institutionNumber: person.institutionNumber ?? "" }));
  },
  canManagePlan:()=>connected && accountAccess.state().phase==="ready" && accountAccess.state().actorId===cloud?.userId && !!accountAccess.state().entry?.projects.some(project=>project.id===cloud?.projectId&&project.canManage), engagement: () => {
  const directory = people.state(), ledger = operations.state();
  if (!currentPermissions()?.instructors.read || directory.phase !== "ready" || ledger.phase !== "ready" || !directory.snapshot || directory.snapshot.projectId !== ledger.snapshot?.projectId) return null;
  return new Map(directory.snapshot.assignments.map(link => [link.programId, directory.snapshot!.people.find(person => person.id === link.instructorId && person.kind === "instructor")?.data.engagementType ?? "unspecified"]));
} });
people.subscribe(() => educationOperations.refreshPermissions());
const evaluationWorkspace = new EvaluationWorkspace(()=>{const op=operations.state(),directory=people.state();return {key:`${authUserId || "anonymous"}:${connected && cloud ? cloud.projectId : "unconnected"}`,programs:op.phase==="ready"&&currentPermissions()?.programs.read?op.snapshot?.programs??null:null,enrollments:op.phase==="ready"&&currentPermissions()?.enrollments.read&&currentPermissions()?.learners.read?op.snapshot?.enrollments??null:null,engagement:directory.phase==="ready"&&currentPermissions()?.instructors.read&&directory.snapshot?.projectId===op.snapshot?.projectId?new Map(directory.snapshot!.assignments.map(a=>[a.programId,directory.snapshot!.people.find(p=>p.id===a.instructorId&&p.kind==="instructor")?.data.engagementType||"unspecified"])):null};});
const inventoryReceiptOCR = new BrowserReceiptOCR();
const inventoryOperations = new SmartInventoryWorkspace(operations, {
  smart: smartInventory,
  workflowAvailable: () => !!currentStaffDutyScope(),
  workflowServices: (scope, active) => {
    const available = () => {
      const duties = currentStaffDutyScope();
      return active() && duties?.userId === scope.userId && duties.projectId === scope.projectId;
    };
    if (!cloud || !available()) return null;
    const cases = createStaffWorkflowApi(cloud.client, scope, available);
    return {
      execution: cases.purchase,
      cases,
      files: createStaffWorkflowFilesApi(cloud.client, scope, available),
    };
  },
  testRecipients: () => currentPagePolicy()?.workScope === "library-inventory",
  // The repository temporarily clears projectId while authenticating a reload.
  // Keep the verified draft owner stable; accessReady hides it until reverified.
  scope: () => verifiedDraftScope.user && verifiedDraftScope.project && authUserId === verifiedDraftScope.user ? { userId: verifiedDraftScope.user, projectId: verifiedDraftScope.project } : null,
  accessReady: () => tab === "구매·물품" && connected && !loadingData && !isTeacherAccount() && hasInventoryWorkspaceAccess(),
  ocr: inventoryReceiptOCR,
  readEvidence: createInventoryEvidenceReader(inventoryReceiptOCR),
  readEvidenceRegion: createInventoryRegionReader(inventoryReceiptOCR),
  compareEvidenceCells: (file, requests, progress, signal) => inventoryReceiptOCR.compareReceiptCells(file, requests, progress, signal),
  readEvidenceCell: (file, region, progress, signal) => inventoryReceiptOCR.recognizeCellRegion(file, region, progress, signal),
  readEvidenceMetadata: (file, region, progress, signal, field) => inventoryReceiptOCR.recognizeMetadataRegion(file, region, progress, signal, field),
  permissions: currentPermissions,
  canUploadEvidence: () => !cloud?.accountAccess,
  uploadEvidence: async (file, operationId) => {
    const scope = smartInventory.selectedScope;
    if (!operationsEvidence || !scope || !connected || smartInventory.readViewState().phase !== "ready" || cloud?.userId !== scope.userId || cloud.projectId !== scope.projectId) throw new Error("로그인과 현재 프로젝트의 운영 권한을 확인해 주세요.");
    const item = await operationsEvidence.uploadNew(scope, file, { bundleId: "operations", title: file.name, documentKind: "evidence", visibility: "operators" }, operationId);
    if (cloud.userId !== scope.userId || cloud.projectId !== scope.projectId || smartInventory.selectedScope?.userId !== scope.userId || smartInventory.selectedScope?.projectId !== scope.projectId) throw new Error("계정이나 프로젝트가 변경돼 문서 연결을 닫았습니다.");
    return item.id;
  },
});
operations.subscribe(() => {
  if (operations.state().phase === "denied") {
    people.disconnect();
    peopleLifecycle.disconnect();
    peopleWorkspace.clearPrivate();
    operationsEvidence?.invalidate();
    educationOperations.clearPrivate();
    inventoryOperations.clearPrivate();
  }
  if (tab === "강사비") instructorPaymentWorkspace.refreshContext();
  evaluationWorkspace.refreshContext();
  refreshEducationDraftContext("출결");
  if ((roleForDashboard(tab) || tab === "안내") && ["ready", "denied"].includes(operations.state().phase) && !operations.state().busy) queueMicrotask(() => { if (roleForDashboard(tab) || tab === "안내") render(); });
});
people.subscribe(() => {
  if (people.state().phase === "denied") {
    operations.disconnect();
    operationsEvidence?.invalidate();
    educationOperations.clearPrivate();
    inventoryOperations.clearPrivate();
    peopleWorkspace.clearPrivate();
  }
  evaluationWorkspace.refreshContext();
  if(tab === "급간식 기록") mealsWorkspace.refreshContext();
});
function refreshEducationDraftContext(page: "출결") {
  if (tab !== page || !connected || loadingData || authBusy) return;
  const host = document.querySelector<HTMLElement>("#attendance-plan");
  if (!host) return;
  host.outerHTML = attendancePlan.view();
  attendancePlan.bind(app);
}
let accessRecheckQueued = false;
let lastAutomaticAccess = "";
let lastFullOperatorScope = "";
let lastLegacyAuthority = "";
function queueAuthorityReload(revoked: boolean, firstAccess = false) {
  if (accessRecheckQueued) return;
  accessRecheckQueued = true;
  setTimeout(() => {
    clearPrivateView();
    notice = revoked ? "전체관리자 또는 업무 권한이 해제돼 업무 자료를 닫았습니다. 내 계정에서 상태를 확인하세요." : "변경된 업무 권한을 확인합니다.";
    void reload(undefined, firstAccess).finally(() => { accessRecheckQueued = false; });
  }, 0);
}
accountAccess.subscribe(() => {
  mealsWorkspace.refreshContext();
  instructorPaymentWorkspace.refreshContext();
  peopleWorkspace.refreshPermissions(); educationOperations.refreshPermissions(); inventoryOperations.refreshPermissions(); officialDraftWorkspace.refreshContext();
  const state = accountAccess.state();
  if (!cloud || !authUserId || state.actorId !== authUserId) return;
  const current = cloud.accountAccess;
  const latest = state.entry?.projects.find(project => project.id === (current?.id || cloud.projectId));
  const scopeKey = `${authUserId}:${cloud.projectId}`;
  const fullOperator = state.phase === "ready" && latest?.mode === "operator" && latest.canManage;
  const legacyPromoted = !current && fullOperator && connected && (cloud.role !== "coordinator" || lastLegacyAuthority === `${scopeKey}:limited`);
  if (!current && connected && state.phase === "ready") lastLegacyAuthority = `${scopeKey}:${fullOperator ? "full" : "limited"}`;
  if (fullOperator && connected && cloud.role === "coordinator") {
    lastFullOperatorScope = scopeKey;
    if (!current && cloud.businessAccess?.role !== "director") {
      // Presentation follows fresh checked authority, never user metadata or a role selector.
      cloud.businessAccess = { role: "director" };
      if (["안내", businessHomePages.staff, businessHomePages.instructor].includes(tab) && canOpenPage(businessHomePages.director)) {
        tab = businessHomePages.director;
        history.replaceState(history.state, "", pageUrl(window.location.href, tab));
      }
      if (!loadingData && !authBusy) setTimeout(() => render(), 0);
    }
  }
  if (state.busy || loadingData || authBusy || accessRecheckQueued) return;
  const legacyRevoked = !current && lastFullOperatorScope === scopeKey && (state.phase === "denied" || state.phase === "ready" && !fullOperator);
  const revoked = legacyRevoked || !!current && (state.phase === "denied" || state.phase === "ready" && !latest);
  const changed = !!current && !!latest && JSON.stringify(current) !== JSON.stringify(latest);
  const first = !connected && state.phase === "ready" ? state.entry?.projects.find(project => project.mode !== "operator") : undefined;
  const firstSignature = first ? `${authUserId}:${first.id}:${first.accountRevision}` : "";
  if (!revoked && !changed && !legacyPromoted && (!first || firstSignature === lastAutomaticAccess)) return;
  if (first) lastAutomaticAccess = firstSignature;
  queueAuthorityReload(revoked, !!first);
});
operatorAccess.subscribe(() => {
  const state = operatorAccess.state();
  if (!cloud || !connected || state.scope?.userId !== authUserId || state.scope.projectId !== cloud.projectId) return;
  const scopeKey = `${authUserId}:${cloud.projectId}`;
  if (state.phase === "ready" && state.snapshot?.operators.some(row => row.userId === authUserId)) lastFullOperatorScope = scopeKey;
  if (state.phase === "denied" && lastFullOperatorScope === scopeKey && !state.busy && !loadingData && !authBusy) queueAuthorityReload(true);
});
let focusCheckActor = "";
let focusCheckTimer: number | undefined;
function scheduleFocusedAccessCheck() {
  if (sessionShielded() || !focusCheckActor || focusCheckTimer !== undefined) return;
  // Run after the current controller promise settles: joining a read that
  // started before focus could still return the previous operator grant.
  focusCheckTimer = window.setTimeout(() => {
    focusCheckTimer = undefined;
    if (sessionShielded() || focusCheckActor !== authUserId) { focusCheckActor = ""; return; }
    if (authBusy || loadingData || accountAccess.selectedActor !== authUserId || accountAccess.state().busy || operatorAccess.state().busy || rolePages.state().busy) return;
    focusCheckActor = "";
    void accountAccess.refresh();
    if (connected) void rolePages.refresh();
  }, 0);
}
window.addEventListener("focus", () => {
  if (sessionShielded()) return;
  focusCheckActor = authUserId;
  scheduleFocusedAccessCheck();
});
accountAccess.subscribe(scheduleFocusedAccessCheck);
operatorAccess.subscribe(scheduleFocusedAccessCheck);
rolePages.subscribe(scheduleFocusedAccessCheck);
const operationsEducationPages = new Set(["교육과정", "수강배정", "예비수강신청", "시간표"]);
let legacyPlanningTool = new URL(window.location.href).searchParams.get("tool") === "browser";
const isLegacyPlanning = (page = tab) => legacyPlanningTool && ["교육과정", "시간표"].includes(page);
function activePageUrl() {
  const url = new URL(pageUrl(window.location.href, tab));
  if (tab === "구매·물품" && inventoryOperations.ui.tab !== "home") url.searchParams.set("inventory", inventoryOperations.ui.tab);
  if (isLegacyPlanning()) url.searchParams.set("tool", "browser");
  else url.searchParams.delete("tool");
  return isStaffDutyPage() && commonStaffDuty.mounted ? commonStaffDuty.boardAddress(url.href).href : url.href;
}
const isOperationsEducation = (page = tab) => operationsEducationPages.has(page) && !isLegacyPlanning(page);
const isPeoplePage = (page = tab) => ["강사·계약", "교육생"].includes(page);
const peopleKind = () => tab === "강사·계약" ? "instructor" as const : "learner" as const;
const isManagementPage = (page = tab) => ["프로젝트 권한 안내", "사용자·권한"].includes(page);
const isOrganizationPage = (page = tab) => ["기관·조직", "기관·기준정보"].includes(page);
const needsDirectoryContext = () => isOrganizationPage() && connected && cloud?.role === "coordinator";
const needsReviewDirectoryContext = () => isManagementPage() && connected && cloud?.role === "coordinator" && !cloud.accountAccess;
const needsDraftLedgerContext = () => (tab === "출결" || !!roleForDashboard(tab) || tab === "안내") && connected && !!cloud && !cloud.accountAccess;
const needsDraftDirectoryContext = () => tab === "상담·지원" && connected && !!cloud && !cloud.accountAccess;
const needsEvaluationData = () => tab === "만족도·모니터링" && connected && !!cloud &&
  (!cloud.accountAccess || withinBusinessScope(tab) && cloud.accountAccess.permissions.documents.write && cloud.accountAccess.permissions.programs.read) && canOpenPage(tab);
const isTeacherAccount = () => cloud?.accountAccess?.mode === "instructor";
const isManagedDocumentPage = () => tab !== journalPage && !!cloud?.accountAccess?.permissions.documents.read &&
  (tab === foundationPage || isDocumentPage(tab) || tab === "공유자료") && canOpenPage(tab) && withinBusinessScope(tab);
const isTeacherProgramsPage = () => tab !== journalPage && isTeacherAccount() && !isSchedulePage(tab) && !["내 계정", "계정 생성", "프로젝트 권한 안내"].includes(tab) && !isManagedDocumentPage() && accessRouteAllowed(cloud!.accountAccess!, tab);
const isOperationsPage = (page = tab) => !isTeacherAccount() && (!cloud?.accountAccess || withinBusinessScope(page)) && (isPeoplePage(page) || isOperationsEducation(page) || page === "구매·물품" || page === libraryPage);
function operatingPageView() {
  if (isPeoplePage()) return peopleWorkspace.view(peopleKind());
  if (isOperationsEducation()) return educationOperations.view(tab as "교육과정" | "교육생" | "수강배정" | "예비수강신청" | "시간표");
  if (tab === "구매·물품") return inventoryOperations.view();
  if (tab === libraryPage) return '<section id="operations-library" aria-label="도서관리">도서대장을 불러오는 중입니다.</section>';
  return null;
}
function foundationDataView() {
  return `<div class="foundation-page">${foundationPolicyView()}${foundationIntake.view()}${foundationLibrary.view()}</div>`;
}

function documentWorkroomView() {
  return '<section class="document-workroom" id="document-workroom" aria-label="교육 문서 작업실"></section>';
}
function projectControl() {
  if (!cloud?.projects.length || (connected && cloud.projects.length === 1)) return "";
  return `<label>프로젝트 선택<select id="project-select" ${authBusy || loadingData || logoutFailed ? "disabled" : ""}><option value="">프로젝트를 선택하세요</option>${cloud.projects.map(p => `<option value="${escape(p.id)}" ${p.id === cloud!.projectId ? "selected" : ""}>${escape(p.name)}</option>`).join("")}</select></label>`;
}
function accountView() {
  const policy = currentPagePolicy();
  const role = !connected ? restrictedStage() === "approval-pending" ? "승인 대기" : "권한 미연결"
    : cloud?.role === "coordinator" ? "전체 관리자"
    : cloud?.approvedVolunteer ? "자원봉사자"
    : policy && !policy.legacyWorkspace ? rolePageRoleLabels[policy.role] : roleLabel(cloud?.role || "");
  return accountCenter.view({
    actorId: authUserId, name: cloud?.signupProfile?.name || "", email: cloud?.userEmail || "", role,
    restricted: !connected, busy: authBusy || loadingData,
    projectControl: projectControl(), profile: accountPasswordWorkspace.view(),
    link: accountEntryWorkspace.view(), pages: connected ? pageRequests.view() : "",
  });
}
function authPanel(signupMode: boolean) {
  const lock = authBusy ? "disabled" : "";
  const authSubmit = `<button type="submit" class="primary" ${lock}>${authBusy ? "요청 확인 중…" : signupMode ? "가입 요청" : "로그인"}</button>`;
  if (!cloud)
    return `<aside class="callout">개발 DB 설정을 확인해 주세요.</aside>`;
  const returnTab = requestedInventoryTab(window.location.search, "account");
  const libraryReturn = new URLSearchParams(window.location.search).get("returnPage") === "operations-library";
  const hint = libraryReturn ? "계정과 프로젝트를 확인한 뒤 도서관리를 엽니다." : returnTab === "scan"
    ? (authUserId ? "물품을 배부할 프로젝트를 선택하세요." : "로그인 후 물품 배부 화면을 엽니다.")
    : returnTab ? "계정과 프로젝트 확인 후 " + inventoryTabNames[returnTab] + " 화면을 엽니다." : "";
  const signedIn = authUserId || cloud.userId || logoutFailed;
  if (!signedIn && !signupMode && resendOnly) {
    return `<aside class="card auth-panel recovery-email">
      <h2>새 인증 메일 받기</h2>
      <p id="confirmation-help">가입한 이메일을 입력하고 가장 최근 메일에서 ‘계정인증’을 누르세요.</p>
      <form id="login-form" novalidate>
        <label class="auth-email-field">이메일<input name="email" type="email" autocomplete="email" value="${escape(authEmail)}" placeholder="가입한 이메일 주소" aria-describedby="confirmation-help" maxlength="254" required ${lock}></label>
        ${resendControls(authBusy, sendingConfirmation)}
        <button type="button" id="show-login" ${lock}>로그인 화면으로</button>
        <p class="new-account-help">아직 가입을 신청하지 않으셨나요? <a href="?view=signup">계정 만들기</a></p>
      </form>
    </aside>`;
  }
  if (signedIn) {
    return `<section class="card auth-panel"><h1>${cloud.projects.length ? "업무 공간 선택" : "연결 상태 확인"}</h1>
      ${hint ? "<p>" + hint + "</p>" : ""}${projectControl()}
      <button id="reload-data" ${lock}>다시 불러오기</button> <button id="logout" ${lock}>로그아웃</button></section>`;
  }
  const heading = signupMode ? "계정 만들기" : "로그인";
  const passwordHelp = '<details class="auth-entry-help"><summary>비밀번호가 기억나지 않나요?</summary><p>교육원으로 전화해 계정 복구 방법을 문의하세요. <a href="tel:0613728396">061-372-8396</a></p></details>';
  const emailValue = signupMode ? signupDraft?.email ?? "" : authEmail;
  const credentials = `<label class="auth-email-field">이메일<input name="email" type="email" value="${escape(emailValue)}" placeholder="이메일 주소를 입력하세요" autocomplete="${signupMode ? "email" : "username"}" autocapitalize="none" spellcheck="false" required maxlength="254" ${lock}></label>
    <div class="auth-password-field"><label>비밀번호<input id="auth-password" name="password" type="password" placeholder="${signupMode ? MIN_PASSWORD_LENGTH + "자 이상" : "비밀번호를 입력하세요"}" autocomplete="${signupMode ? "new-password" : "current-password"}" ${signupMode ? `minlength="${MIN_PASSWORD_LENGTH}" aria-describedby="signup-password-help"` : ""} required ${lock}></label><button type="button" id="toggle-password" aria-controls="auth-password" aria-label="비밀번호 보기" title="비밀번호 보기" aria-pressed="false" ${lock}><svg aria-hidden="true" viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12Q6 5 12 5T22 12Q18 19 12 19T2 12Z"/><circle cx="12" cy="12" r="3"/><path class="eye-slash" d="M3 3l18 18"/></svg></button></div>`;
  const signupFields = signupMode ? signupProfileFields(authBusy, signupDraft) : "";
  const afterCredentials = signupMode
    ? `<label class="auth-confirm-field">비밀번호 확인<input name="confirm" type="password" autocomplete="new-password" placeholder="비밀번호를 한 번 더 입력하세요" minlength="${MIN_PASSWORD_LENGTH}" aria-describedby="signup-password-help" required ${lock}></label><p class="auth-field-hint" id="signup-password-help">${MIN_PASSWORD_LENGTH}자 이상 입력하세요.</p>${authSubmit}`
    : `<div class="auth-remember-row"><label class="remember-email"><input id="remember-email" type="checkbox" ${rememberEmail ? "checked" : ""} ${lock}> 이 기기에 이메일 저장</label>${readRememberedEmail(emailStorage) ? `<button type="button" id="forget-email" ${lock}>저장한 이메일 지우기</button>` : ""}</div>${authSubmit}`;
  return `<aside class="card auth-panel">${hint ? "<p>" + hint + "</p>" : ""}<h2 class="entry-form-title">${heading}</h2><div class="auth-mode-actions" role="group" aria-label="계정 화면"><button type="button" id="show-login" aria-label="로그인 화면" ${lock} aria-pressed="${!signupMode}">로그인</button><button type="button" id="show-signup" ${lock} aria-pressed="${signupMode}">계정 만들기</button></div><form id="${signupMode ? "signup-form" : "login-form"}" ${signupMode ? "novalidate" : ""}>${signupFields}${credentials}${afterCredentials}</form>${signupMode ? "" : passwordHelp}</aside>`;
}
function accessEntry(signup: boolean) {
  if (authUserId) return accountView();
  return accessEntryView({
    signup,
    authPanelHtml: authPanel(signup),
    confirmationHtml: cloud && !authUserId && !cloud.userId && !logoutFailed && !signup && !resendOnly
      ? resendPanel(authBusy, sendingConfirmation) : "",
  });
}
function discardRestrictedWorkspaces(preserveFoundationDraft = false, discardDocuments = true) {
  roadmapSheet.clear();
  updateHistory.clear();
  stopCalendarRefresh?.();
  stopCalendarRefresh = undefined;
  academicSchedule.unmount();
  projectWorkspacesReady = false;
  evaluationWorkspace.clear();
  meetingWorkspace.clear();
  mealsWorkspace.clear();
  instructorPaymentWorkspace.clear();
  officialDraftWorkspace.clear();
  journal.clear();
  documents.disconnect(discardDocuments);
  leaveWorkspace.disconnect();
  hrWorkspace.clearPrivate();
  staffDirectoryWorkspace.clearPrivate();
  commonStaffDuty.clearPrivate();
  if (!preserveFoundationDraft) foundationIntake.clearPrivate();
  foundationLibrary.disconnect();
  operations.disconnect();
  smartInventory.disconnect();
  closeLedger();
  closeForms();
  closeLibrary();
  people.disconnect();
  peopleWorkspace.clearPrivate();
  peopleLifecycle.disconnect();
  teacherProgramsWorkspace.clearPrivate();
  organizationWorkspace.clearPrivate();
  operationsEvidence?.invalidate();
  educationOperations.clearPrivate();
  inventoryOperations.clearPrivate();
}

function pageRestrictionNotice() {
  const policy = currentPagePolicy();
  const view = rolePageView(tab);
  const blocked = view !== null && policy?.blockedPages.includes(view) && !policy.mandatoryPages.includes(view);
  const title = blocked ? "역할에서 차단한 페이지입니다" : "이 페이지를 열 수 없습니다";
  const reason = blocked ? "현재 역할의 차단 설정이 개인 추가 권한보다 먼저 적용됩니다. 업무상 접근이 필요하면 기관 관리자에게 역할 설정 변경을 요청하세요."
    : policy ? "업무 홈에서 역할에 배정된 페이지와 개인에게 추가된 페이지를 확인하세요." : "현재 기관의 페이지 권한을 확인한 뒤 업무를 열 수 있습니다.";
  return `<section id="role-page-access-gate" class="card access-gate"><h1>${title}</h1><p>${reason}</p><button type="button" data-go="안내">업무 홈</button> <button type="button" data-go="내 계정">내 계정</button> <button type="button" id="role-page-retry">페이지 권한 다시 확인</button></section>`;
}

function pruneRestrictedLinks(host: Element) {
  const policy = currentPagePolicy();
  if (policy === undefined) return;
  const selector = "[data-go],a[href*='view='],[data-inventory-quick-scan]";
  const controls = Array.from(host.querySelectorAll<HTMLElement>(selector));
  if (host instanceof HTMLElement && host.matches(selector)) controls.push(host);
  for (const element of controls) {
    let destination = element.dataset.go;
    if (!destination && element.hasAttribute("data-inventory-quick-scan")) destination = "구매·물품";
    if (!destination && element instanceof HTMLAnchorElement && element.origin === window.location.origin)
      destination = pageFromUrl(normalizeLegacyInventoryUrl(element.href, operationalInventory));
    if (destination && (!canOpenPage(destination) ||
        cloud?.accountAccess && !withinBusinessScope(destination) && !pageAccessException(policy, destination))) element.remove();
  }
}

// Workspaces repaint parts of their own DOM after reads, without repainting the shell.
new MutationObserver(records => {
  const policy = currentPagePolicy();
  if (policy === undefined) return;
  for (const record of records) for (const node of Array.from(record.addedNodes))
    if (node instanceof HTMLElement && node.isConnected) pruneRestrictedLinks(node);
}).observe(app, { childList: true, subtree: true });

function pageOnlyGrant(page: string): boolean {
  return connected && pageAccessException(currentPagePolicy(), page) && !withinBusinessScope(page);
}

function policySignature(policy: RolePageAccessSnapshot | null | undefined): string {
  return policy ? JSON.stringify([policy.projectId, policy.actorId, policy.role, policy.workScope, policy.canManage, policy.legacyWorkspace, policy.allowedPages, policy.mandatoryPages, policy.roleExceptionPages, policy.personalPages, policy.blockedPages]) : "";
}

function syncVerifiedPagePolicy() {
  const status = rolePages.state();
  if (status.phase === "loading") {
    if (isStaffDutyPage() && !commonStaffDuty.holdDraftForPolicyCheck()) commonStaffDuty.suspend();
    return;
  }
  lastVerifiedPages = status.snapshot;
  if (ledgerSession) {
    if (ledgerSession.key !== ledgerAccess()?.key) closeLedger();
    else if (status.phase === "ready") ledgerSession.refresh?.();
  }
  if (formsSession) {
    if (formsSession.key !== formsAccess()?.key) closeForms();
    else if (status.phase === "ready") formsSession.refresh?.();
  }
  if (commonStaffDuty.holdingDraft && !status.snapshot) commonStaffDuty.clearPrivate();
  if (!connected || loadingData || authBusy || saving || status.phase === "disconnected") return;
  const policy = currentPagePolicy(), next = policySignature(policy);
  if (isStaffDutyPage() && status.phase === "ready") {
    const scope = currentStaffDutyWorkspaceScope(status);
    if (scope) commonStaffDuty.connect(scope, true);
    else commonStaffDuty.clearPrivate();
  }
  if (next === appliedPageSettings) return;
  appliedPageSettings = next;
  if (!policy || !canOpenPage(tab)) {
    discardRestrictedWorkspaces();
    routeSearchDraft = null;
    state = emptyState();
    writable = false;
  } else if (!projectWorkspacesReady || needsSharedPageRead(tab)) {
    if (!checkingNavigation) void reload(policy);
    return;
  }
  render();
}
rolePages.subscribe(syncVerifiedPagePolicy);

function clearPrivateView(preserveFoundationDraft = false) {
  clearStatusToast();
  mobileBackStack.clear();
  stageNotifications.clear();
  accessAlert.clear();
  closeAuthGuidance();
  dismissSignupValidation();
  const passwordWasBusy = accountPasswordWorkspace.busy;
  accountPasswordWorkspace.clear();
  if (passwordWasBusy) authBusy = false;
  discardRestrictedWorkspaces(preserveFoundationDraft, false);
  projectWorkspacesReady = false;
  appliedPageSettings = "";
  loadedTables = "";
  navigationSequence++;
  pendingWorkspacePage = "";
  routeSearchDraft = null;
  rolePages.disconnect();
  accountReview.clear();
  accountCenter.clear();
  pageRequests.clearPrivate();
  pageSettingsWorkspace.clearPrivate();
  accountAccess.disconnect();
  operatorAccess.disconnect();
  accountEntryWorkspace.clearPrivate();
  accountManagementWorkspace.clearPrivate();
  operatorWorkspace.clearPrivate();
  lastFullOperatorScope = "";
  lastLegacyAuthority = "";
  draftRecovery.clear();
  verifiedDraftScope = { user: "", project: "" };
  taskDrafts.clear();
  opinionDrafts.clear();
  taskFilters = emptyTaskFilters();
  feedbackFilters = emptyFeedbackFilters();
  lastLoadedAt = null;
  loadingData = false;
  viewGeneration++;
  connected = false;
  writable = false;
  selected = "";
  identity = "미로그인";
  state = {
    schemaVersion: 1,
    tasks: [],
    feedback: [],
    decisions: [],
    phases: [],
    replies: [],
    reviews: [],
  };
  requestIds.clear();
}
function accountNavigation() {
  return `<nav class="account-nav" aria-label="계정 메뉴"><span class="account-state">${authUserId ? connected ? cloud?.businessAccess ? `${(cloud.approvedVolunteer ? "자원봉사자" : businessRoleNames[cloud.businessAccess.role])} 업무` : `개발 · ${escape(roleLabel(cloud?.role || ""))}` : "프로젝트 확인 필요" : "방문자"}</span><a href="?view=account" data-go="내 계정">${authUserId ? "내 계정" : "로그인"}</a>${!authUserId ? '<a href="?view=signup" data-go="계정 생성">계정 만들기</a>' : ""}${mobileMenuButton}${authUserId || cloud?.userId || logoutFailed ? `<button type="button" id="portal-logout" aria-label="로그아웃 (상단 메뉴)" class="account-logout" ${authBusy ? "disabled" : ""}>로그아웃</button>` : ""}</nav>`;
}
function specialView(): string | undefined {
  if (isAccountEntryPage(tab)) return accessEntry(!authUserId && tab === "계정 생성");
  if (isOrganizationPage()) {
    if (!cloudMode || !connected || cloud?.role !== "coordinator") return `<section class="card access-gate"><h1>기관·조직</h1><p>현재 프로젝트의 관리자 계정으로 조직과 업무 연결을 확인하세요.</p><button data-go="내 계정">내 계정 확인</button></section>`;
    return organizationWorkspace.view();
  }
  if (isManagementPage()) {
    if (!cloudMode || !connected || cloud?.role !== "coordinator") return `<section class="card access-gate"><h1>관리자 전용 화면</h1><p>선택한 프로젝트의 관리자 권한을 확인한 뒤 이용할 수 있습니다.</p><button data-go="내 계정">내 계정 확인</button><button data-go="안내">업무 시작</button></section>`;
    return pageSettingsWorkspace.view(cloud.projectId, accountManagementWorkspace.view(cloud.projectId),
      accountChangeHistoryView(), accountReviewView(), operatorWorkspace.view(cloud.projectId), pageRequests.view(true));
  }

  return undefined;
}
function administrationContext(): AdministrationContext {
  const access = connected ? cloud?.businessAccess : null;
  return {
    role: access?.role || previewBusinessRole,
    staffFocus: access?.role === "staff" ? access.staffFocus : previewStaffFocus,
    verified: !!access,
    localPreview: !cloudMode,
    staffDutyAccess: !!currentStaffDutyScope(),
    shortcutAllowed: page => canOpenPage(page) && withinBusinessScope(page),
    pagePolicy: currentPagePolicy(),
    developmentAccess: !cloudMode || connected && !cloud?.accountAccess,
    ...(cloud?.accountAccess ? { instructorId: cloud.accountAccess.instructorId, accountMode: cloud.accountAccess.mode as "staff" | "instructor", accountPermissions: cloud.accountAccess.permissions, approvedVolunteer: cloud.approvedVolunteer } : {}),
  };
}
function limitedPageContent(page: string, policy: RolePageAccessSnapshot, context: AdministrationContext): string {
  const screen = findScreen(page) ?? (isManagementPage(page) ? findScreen("settings-access") : undefined);
  if (!screen) return pageRestrictionNotice();
  if (screen.view === "settings-access" || screen.view === "settings-basics") {
    const institution = cloud?.projects.find(project => project.id === policy.projectId)?.name || cloud?.accountAccess?.label || "현재 기관";
    return personalSettingsPage(screen, policy, institution);
  }
  const role = roleForDashboard(page);
  if (role) return administrationDashboard(role, { staffFocus: context.staffFocus, preview: false, authenticated: true, connected: true,
    pageVisible: destination => canOpenPage(destination) && withinBusinessScope(destination), operations: null, canReadAttendance: false, showInventoryScan: false, limitedDataView: true });
  // A page grant must never render cached agendas, survey results or private rows.
  return administrationScreen(screen.page, pageDataRequirement(screen))!;
}

function administrationPageView(context: AdministrationContext): string | null {
  const policy = currentPagePolicy();
  if (isStaffDutyPage()) return currentStaffDutyScope() ? commonStaffDuty.view() : '<section class="card access-gate"><h1>통합 업무분장</h1><p>현재 기관에서 승인된 내부직원 계정만 이용할 수 있습니다.</p><button data-go="내 계정">내 계정 · 기관 확인</button><button id="role-page-retry">접근 다시 확인</button></section>';
  if (connected && !canOpenPage(tab)) return pageRestrictionNotice();
  if (tab === "예비수강신청") {
    if (!connected) return '<section class="card access-gate"><h1>예비수강신청</h1><p>등록 교육생 명단과 수강 이력을 보려면 행정망에 로그인하고 소속 기관에 연결해 주세요.</p><button type="button" data-go="내 계정">로그인 · 기관 연결</button></section>';
    if (!withinBusinessScope(tab)) return administrationAccessNotice(context);
    return educationOperations.view("예비수강신청");
  }
  if (connected && tab === "구매·물품" && !withinBusinessScope(tab)) {
    return administrationScreen(tab, isTeacherAccount() ? "물품 원장은 담당 직원 계정에서 이용할 수 있습니다."
      : "재고 수량과 입출고 내역은 물품관리 조회 권한이 있는 직원만 확인할 수 있습니다. 권한이 필요하면 기관 관리자에게 문의하세요.");
  }
  if (tab === "알림" && currentStaffDutyScope()) return `<section class="stage-notification-page" aria-labelledby="stage-notification-title">
    <header class="stage-notification-heading">
      <h1 id="stage-notification-title">${navigationArt("notifications")}업무 단계 알림</h1>
      <div class="stage-notification-heading-actions"><button type="button" class="stage-help-popup-settings" data-stage-help-popup-preference hidden></button></div>
    </header>
    <div data-stage-notification-list></div>
  </section>`;
  if (policy && pageOnlyGrant(tab)) return limitedPageContent(tab, policy, context);
  if (!loadingData && ledgerAccess())
    return '<section id="office-ledger" aria-label="업무 대장"><p role="status">업무대장을 여는 중입니다.</p></section>';
  if (tab === formsPage && formsAccess() && !loadingData)
    return '<section id="work-forms" aria-label="공유 업무 서식 보관함"><p role="status">서식함을 여는 중입니다.</p></section>';
  const managed = cloud?.accountAccess;
  if (managed && connected && ["내정보", "도움말"].includes(tab) && canOpenPage(tab)) {
    return tab === "내정보" ? `<section class="card"><h1>내정보</h1><p>${escape(ownAccountLabel(cloud!.userId, cloud!.userEmail))}</p><button data-go="내 계정">내 계정 권한 연결</button></section>`
      : '<section class="card"><h1>도움말</h1><p>업무 홈에서 담당 업무를 열 수 있습니다. 내 계정에서 소속 기관과 연결 상태를 확인하세요.</p><button data-go="안내">업무 홈</button> <button data-go="내 계정">내 계정</button></section>';
  }
  if (connected && tab === "안내" && policy !== undefined && (!policy || !canOpenPage(businessHomePages[context.role]))) {
    const screens = navigationCatalog.filter(screen => !!policy && !["auth", "personal", "dashboard"].includes(screen.menu) && administrationVisible(screen, context));
    return `<section class="card"><h1>내 업무 공간</h1><div class="row">${screens.map(screen => `<button data-go="${escape(screen.page)}">${escape(screen.title)}</button>`).join("")}<button data-go="내 계정">내 계정</button></div></section>`;
  }
  if (connected && managed) {
    if (!withinBusinessScope(tab)) return administrationAccessNotice(context);
    if (["내 계정", "계정 생성"].includes(tab)) return null;
    if (tab === journalPage) return documentWorkroomView();
    if (isManagedDocumentPage()) return `<section><h1>${tab === "공유자료" ? "공유자료" : "권한으로 연결된 업무 자료"}</h1><p>배정과 열람 권한이 있는 보호자료만 표시합니다. 부분권한 계정의 자료 편집·업로드는 현재 제공하지 않습니다.</p>${foundationLibrary.view()}</section>`;
    if (isTeacherProgramsPage()) return teacherProgramsWorkspace.view(managed.id);
    if (tab === "기안하기") return officialDraftWorkspace.view();
    if (isCommonDocumentPage(tab)) {
      if (tab === "회의 관리") return meetingWorkspace.view(!managed.permissions.documents.write);
      if (tab === "만족도·모니터링") return evaluationWorkspace.view(!managed.permissions.documents.write);
      return administrationScreen(tab);
    }
    if (tab === "안내" || roleForDashboard(tab)) return `<section class="card"><h1>내 업무 공간</h1><p>승인받은 업무 분류를 선택하세요.</p><div class="row">${canOpenInventoryScan() ? `<a class="admin-button" data-inventory-quick-scan href="${inventoryQuickScanHref}">물품 QR 찍기</a>` : ""}${[staffDutyPage, "학사일정", "교육과정", journalPage, "교육생", "수강배정", "강사·계약", "구매·물품", libraryPage, "기초자료 연결"].filter(page => withinBusinessScope(page) && canOpenPage(page)).map(page => `<button data-go="${escape(page)}">${escape(findScreen(page)?.title ?? page)}</button>`).join("")}</div></section>`;
    return null;
  }
  if (isManagementPage() || isOrganizationPage()) return null;
  if (tab === "안내") return intro();
  const screen = findScreen(tab);
  if (context.verified && screen && !administrationVisible(screen, context)) return administrationAccessNotice(context);
  const dashboardRole = roleForDashboard(tab);
  if (dashboardRole) return intro(dashboardRole);
  if (tab === leavePage) return leaveWorkspace.view();
  if (isHrPage()) return hrWorkspace.view();
  if (isStaffDirectoryPage()) return staffDirectoryWorkspace.view();
  if(tab === "만족도·모니터링") return evaluationWorkspace.view();
  if(tab === "급간식 기록") return mealsWorkspace.view();
  if (tab === updateHistoryPage) return '<section class="update-history" aria-label="업데이트 이력"></section>';
  if(tab === "회의 관리") return meetingWorkspace.view();
  if (tab === "상담·지원") {
    const sections = screen?.tabs ?? [];
    const menuIcons = ["≡", "▤", "✓", "▱", "▣", "▤", "◉", "▤", "✓", "▤"];
    return `<section class="counsel-workspace" aria-label="상담 및 등록관리">
      <div class="counsel-layout">
        <nav class="counsel-nav" aria-label="상담·지원 하위 메뉴">
          <p>상담 및 등록관리</p>
          ${sections.map((label, index) => `<button type="button" data-counseling-section="${index}" ${index === 0 ? 'aria-current="page"' : ""}><span class="counsel-nav-icon" aria-hidden="true">${menuIcons[index] ?? ""}</span><span class="counsel-nav-label">${escape(label)}</span></button>`).join("")}
        </nav>
        <div class="counsel-content">
          <header class="counsel-heading">
            <div><h1 id="counseling-section-title">${escape(sections[0] ?? "상담·지원")}</h1><p id="counseling-section-description">신청 현황, 희망 과목 및 등록 안내를 한 곳에서 관리합니다.</p></div>
            <div id="waitlist-application"></div>
          </header>
          <p id="counseling-pending" hidden>세부 기능은 준비 중입니다.</p>
          <div id="waitlist-management"></div><div id="registration-management" hidden></div><div id="consent-management" hidden></div><div id="initial-counseling-management" hidden></div><div id="learner-card-management" hidden></div><div id="counseling-journal-management" hidden></div><div id="behavior-observation-management" hidden></div><div id="education-support-plan-management" hidden></div><div id="education-review-management" hidden></div><div id="assessment-material-management" hidden></div>
        </div>
      </div>
    </section>`;
  }
  if(tab === "강사비") return instructorPaymentWorkspace.view();
  if(tab === "학력인정") return academicRecognitionView();
  if(tab === "출결") return attendancePlan.view();
  if(tab === "기안하기") return officialDraftWorkspace.view();
  return administrationScreen(tab);
}
function routeSearchFocus() {
  const input = app.querySelector<HTMLInputElement>("#admin-menu-search");
  const active = document.activeElement;
  if (!input || !active?.closest(".admin-search")) return null;
  return {
    resultPage: active.closest<HTMLElement>("[data-search-page]")?.dataset.searchPage,
    expanded: input.getAttribute("aria-expanded") === "true",
    start: input.selectionStart,
    end: input.selectionEnd,
  };
}

function restoreRouteSearch(focus: ReturnType<typeof routeSearchFocus>) {
  const input = app.querySelector<HTMLInputElement>("#admin-menu-search");
  const results = app.querySelector<HTMLElement>("#admin-search-results");
  if (!input || !results) return;
  input.value = routeSearchDraft ?? "";
  if (!focus || routeSearchDraft === null) return;
  // Recompute the matches using this shell's current page permissions.
  if (document.activeElement === input) input.dispatchEvent(new Event("input"));
  else input.focus({ preventScroll: true });
  if (!focus.expanded) {
    input.setAttribute("aria-expanded", "false");
    results.hidden = true;
  }
  if (focus.start !== null && focus.end !== null) input.setSelectionRange(focus.start, focus.end);
  if (focus.expanded && focus.resultPage) {
    const match = Array.from(results.querySelectorAll<HTMLElement>("[data-search-page]")).find(button => button.dataset.searchPage === focus.resultPage);
    match?.focus({ preventScroll: true });
  }
}

function focusNavigationTarget(entry: number, target: HTMLElement | null) {
  if (entry === navigationSequence && !(routeSearchDraft !== null && document.activeElement?.closest(".admin-search"))) target?.focus();
}
function rememberActiveTab() {
  return tab === libraryPage || ["DOC-02","OPS-04","OPS-05"].includes(findScreen(tab)?.id??"");
}
function libraryTabScroll(): number | null {
  const strip = app.querySelector<HTMLElement>("#main > .admin-tabs");
  if (!rememberActiveTab() || !strip?.clientWidth || strip.scrollWidth <= strip.clientWidth ||
      strip.querySelector<HTMLElement>('[aria-current="page"]')?.dataset.go !== tab) return null;
  return strip.scrollLeft;
}
function restoreLibraryTabScroll(previous: number | null) {
  if (!rememberActiveTab()) return;
  const strip = app.querySelector<HTMLElement>("#main > .admin-tabs");
  const selected = strip?.querySelector<HTMLElement>('[aria-current="page"]');
  if (!strip?.clientWidth || !selected || strip.scrollWidth <= strip.clientWidth) return;
  if (previous !== null) { strip.scrollLeft = previous; return; }
  const bounds = strip.getBoundingClientRect(), button = selected.getBoundingClientRect();
  if (button.right > bounds.right) strip.scrollLeft += button.right - bounds.right + 8;
  else if (button.left < bounds.left) strip.scrollLeft -= bounds.left - button.left + 8;
}
function refreshDocumentShell(context: AdministrationContext) {
  const previousLibraryScroll = libraryTabScroll();
  const searchFocus = routeSearchFocus();
  const sidebar = document.querySelector<HTMLElement>("#admin-sidebar");
  const dutySubmenu = sidebar?.querySelector<HTMLElement>("#admin-duty-submenu");
  if (sidebar) sidebar.outerHTML = administrationNavigation(tab, context, workspacePages);
  if (dutySubmenu) document.getElementById("admin-duty-submenu")?.replaceWith(dutySubmenu);
  const tabs = document.querySelector<HTMLElement>("#main > :is(.admin-tabs, .admin-education-navigation)");
  if (tabs) tabs.outerHTML = administrationTabs(tab, context);
  app.querySelector("dialog.shortcut-editor")?.remove();
  const mobile = app.querySelector(".admin-mobile-nav");
  if (mobile) mobile.outerHTML = administrationMobileNavigation(tab, context, workspacePages);
  const search = app.querySelector<HTMLInputElement>("#admin-menu-search");
  const results = app.querySelector<HTMLElement>("#admin-search-results");
  if (results) { results.innerHTML = ""; results.hidden = true; }
  search?.setAttribute("aria-expanded", "false");
  bindAdministrationShell(app, context, workspacePages, navigateShell, () => {}, tab);
  app.querySelectorAll<HTMLElement>(".admin-sidebar [data-go],.admin-tabs [data-go]").forEach(button => {
    button.onclick = event => navigateFromButton(event, button);
  });
  bindWorkspacePicker();
  restoreRouteSearch(searchFocus);
  restoreLibraryTabScroll(previousLibraryScroll);
}
function renderConfirmationScreen(reason: SignupLinkResult) {
  const actor = authUserId;
  app.classList.remove("admin-menu-open");
  app.classList.add("admin-entry-page");
  app.innerHTML = `<a href="#main" class="skip">본문 바로가기</a>
    <main class="entry-main" id="main" tabindex="-1">${confirmationRecoveryView(reason, !!actor)}</main>
    ${privacyFooterView()}`;
  bindPrivacyNotice(app);
  const current = app.querySelector<HTMLButtonElement>("#recovery-current");
  if (current) current.onclick = () => {
    if (!current.isConnected || actor !== authUserId) return;
    confirmationScreen = null;
    tab = "내 계정";
    history.replaceState(history.state, "", pageUrl(window.location.href, tab));
    notice = "";
    void reload();
  };
  const switchDialog = app.querySelector<HTMLDialogElement>("#recovery-switch");
  for (const action of ["login", "resend"] as const) {
    const button = app.querySelector<HTMLButtonElement>("#recovery-" + action);
    if (!button) continue;
    const proceed = async () => {
      if (!button.isConnected || actor !== authUserId || authBusy) return;
      tab = "내 계정";
      if (actor) {
        await logoutCurrentSession();
        if (sessionShielded() || authUserId) return;
      }
      confirmationScreen = null;
      resendOnly = action === "resend";
      // Do not direct a recovery request to a different, remembered account.
      authEmail = "";
      rememberEmail = false;
      notice = "";
      history.replaceState(history.state, "", pageUrl(window.location.href, tab));
      render();
      app.querySelector<HTMLInputElement>("#login-form [name=email]")?.focus();
    };
    button.onclick = () => {
      if (!switchDialog) return void proceed();
      switchDialog.returnValue = "";
      switchDialog.onclose = () => {
        if (switchDialog.returnValue === "continue") void proceed();
      };
      switchDialog.showModal();
    };
  }
  app.querySelector<HTMLElement>("#recovery-title")?.focus({ preventScroll: true });
}

function renderEntry() {
  app.classList.remove("admin-menu-open");
  app.classList.add("admin-entry-page");
  if (authInitializing || (authUserId && (loadingData || !cloud?.userId && authBusy))) {
    app.innerHTML = '<main class="entry-loading" id="main" aria-busy="true"><p id="notice" role="status">로그인 정보를 확인하고 있습니다.</p></main>';
    return;
  }
  const restricted = restrictedStage();
  if (restricted && tab !== "내 계정") {
    tab = "내 계정";
    history.replaceState(history.state, "", pageUrl(window.location.href, tab));
  }
  const content = !authUserId ? accessEntry(tab === "계정 생성")
    : restricted ? accountView()
    : `<div class="entry-projects">${authPanel(false)}</div>`;
  app.innerHTML = `<a href="#main" class="skip">본문 바로가기</a>
    <main id="main" class="entry-main" tabindex="-1">
      <div id="notice" tabindex="-1" role="status" aria-live="polite"></div>${content}
    </main>${privacyFooterView()}`;
  showNotice(true);
  bindPrivacyNotice(app);
  bindAccountControls();
  app.querySelectorAll<HTMLElement>('[data-go="내 계정"]').forEach(link => {
    link.onclick = () => { void navigateWorkspace("내 계정"); };
  });
}

function render() {
  roadmapSheet.unmount();
  if (sessionShielded()) {
    // Do not mount the previous account (or start any reads) while the SDK
    // still holds a session during a slow, failed or interrupted logout.
    app.classList.add("admin-entry-page");
    app.innerHTML = logoutScreen(closingSession);
    return;
  }
  const query = new URLSearchParams(window.location.search);
  if (query.get("view") === "education-support" && query.get("apply") === "waitlist") {
    if (!app.querySelector("#public-waitlist")) {
      app.innerHTML = '<main class="admin-page"><section class="card"><h1>대기자 신청</h1><div id="public-waitlist"></div></section></main>';
      const host = app.querySelector<HTMLElement>("#public-waitlist")!;
      mountWaitlist(host, () => {
        const projectId = import.meta.env.VITE_WAITLIST_PROJECT_ID;
        return cloud && projectId ? { client: cloud.client, projectId } : null;
      });
    }
    return;
  }
  if (confirmationScreen && !authInitializing) return renderConfirmationScreen(confirmationScreen);
  if (librarySession && librarySession.key !== libraryAccess()?.key) closeLibrary();
  if (formsSession && (tab !== formsPage || formsSession.key !== formsAccess()?.key)) closeForms();
  if (ledgerSession && ledgerSession.key !== ledgerAccess()?.key) closeLedger();
  scheduleFocusedAccessCheck();
  dismissSignupValidation();
  if (cloudMode && authInitializing) return renderEntry();
  const inventoryLaunch = cloudMode && tab === "구매·물품" && requestedInventoryTab(window.location.search);
  const libraryLaunch = cloudMode && tab === libraryPage;
  const chooseScanProject = !!authUserId && !connected && !loadingData && !!cloud && cloud.projects.length > 1 && !cloud.projectId;
  if ((inventoryLaunch || libraryLaunch) && !authInitializing && (!authUserId || chooseScanProject) || requiresLoginEntry(cloudMode, !!authUserId, tab)) {
    tab = "내 계정";
    const destination = inventoryLaunch ? inventoryAddress(window.location.href, "account", inventoryLaunch) : new URL(pageUrl(window.location.href, tab));
    if (libraryLaunch) destination.searchParams.set("returnPage", "operations-library");
    history.replaceState(null, "", destination.href);
  }
  if (tab !== "계정 생성" || authUserId) signupDraft = undefined;
  if (cloudMode && (!connected || !authUserId)) return renderEntry();
  app.classList.remove("admin-entry-page");
  const context = administrationContext();
  const contextKey = JSON.stringify({ ...context, projectRole: cloud?.role, pagePolicy: policySignature(context.pagePolicy) });
  // Preserve the live document frame across status renders; replacing its DOM loses editor state.
  const accountMode = cloud?.accountAccess?.mode ?? "legacy";
  const blockedPage = connected && !canOpenPage(tab);
  if (blockedPage && projectWorkspacesReady) {
    discardRestrictedWorkspaces();
    state = emptyState();
    writable = false;
  }
  const canPreserveWorkspace = !blockedPage && withinBusinessScope(tab) && renderedAccountMode === accountMode && (!authUserId || connected || loadingData);
  const notificationScope = tab === "알림" ? currentStaffDutyScope() : null;
  // Keep focused controls mounted while the same verified notification view refreshes.
  const keepSchedule = isSchedulePage(tab) && contextKey === renderedAdministrationContext &&
    !!app.querySelector("#academic-schedule .schedule-content");
  const keepHistoryOrForms = tab === updateHistoryPage && updateHistory.mounted ||
    tab === formsPage && formsSession?.host.isConnected || ledgerSession?.host.isConnected;
  const keepNotifications = !!notificationScope && stageNotifications.mounted(notificationScope, currentPagePolicy()?.revision ?? 0);
  if (canPreserveWorkspace && (keepSchedule || keepHistoryOrForms || keepNotifications || isDocumentPage(tab) && documents.mounted || tab === journalPage && journal.mounted || tab === leavePage && leaveWorkspace.mounted || isStaffDirectoryPage() && staffDirectoryWorkspace.mounted || isStaffDutyPage() && commonStaffDuty.mounted || isHrPage() && hrWorkspace.mounted && hrWorkspace.matches("trip") || tab === foundationPage && foundationIntake.mounted && foundationLibrary.mounted || isManagedDocumentPage() && foundationLibrary.mounted || isPeoplePage() && peopleWorkspace.mounted || isOperationsEducation() && educationOperations.mounted || tab === "구매·물품" && inventoryOperations.mounted || tab === libraryPage && librarySession?.host.isConnected || isManagementPage() && accountManagementWorkspace.mounted || isTeacherProgramsPage() && teacherProgramsWorkspace.mounted || isOrganizationPage() && organizationWorkspace.mounted)) {
    if (contextKey !== renderedAdministrationContext) refreshDocumentShell(context);
    renderedAdministrationContext = contextKey;
    showNotice(true);
    const account = document.querySelector(".account-nav");
    if (account && cloudMode) {
      const menuButton = account.querySelector("#admin-menu-toggle");
      account.outerHTML = accountNavigation();
      if (menuButton) app.querySelector("#admin-menu-toggle")?.replaceWith(menuButton);
      document.querySelectorAll<HTMLAnchorElement>(".account-nav [data-go]").forEach(link => {
        link.onclick = event => {
          if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          void navigateWorkspace(link.dataset.go || "내 계정");
        };
      });
    }
    pruneRestrictedLinks(app);
    syncStageNotifications();
    return;
  }
  const searchFocus = routeSearchFocus();
  closeLedger();
  closeForms();
  closeLibrary();
  const previousLibraryScroll = libraryTabScroll();
  renderedAdministrationContext = contextKey;
  renderedAccountMode = accountMode;
  const inventoryShell = (tab === "구매·물품" || tab === libraryPage);
  const developmentPage = tab !== updateHistoryPage && groupForPage(tab)?.key === "development" || ["샘플 검토", "분야별 공동개발", "전자결재 체험"].includes(tab);
  // Only disconnected previews need a warning. The authenticated workspace has no status banner.
  const previewWarning = connected || isSchedulePage(tab) ? "" : collaborationPreview
    ? "공동개발 미리보기 · DB 미연결 · 실제 개인정보를 입력하지 마세요."
    : "업무 화면 미리보기 · 원장·직원·외부강사 화면 구성을 확인할 수 있습니다. 계정 권한은 바뀌지 않습니다.";
  const account = cloudMode ? accountNavigation() : `<nav class="account-nav" aria-label="계정 메뉴"><span class="account-state">화면 미리보기</span><a href="?view=account" data-go="내 계정">내 계정</a>${mobileMenuButton}${developmentPage ? `<label>체험 이름<select id="identity">${["검수 참여자", "통합 담당자", ...Array.from({ length: 7 }, (_, i) => `개발 참여자 ${i + 1}`)].map(value => `<option value="${escape(value)}" ${identity === value ? "selected" : ""}>${escape(value)}</option>`).join("")}</select></label>` : ""}</nav>`;
  const content = administrationPageView(context) ?? operatingPageView() ?? specialView() ?? ({ "AI 공동개발 시작": () => developmentStart(state, cloudMode, connected), "사업 설계 · start.md": () => foundationView(state, cloudMode && connected, window.location.hash), 안내: intro, "설명회 · 참여 분야": () => workstreamOverview(state, cloudMode && connected), 로드맵: roadmap, "작업 보드": board, "샘플 검토": sample, "제안·검수": feedback, 결정사항: decisions, "책임자 대시보드": dashboard, "기초자료 연결": foundationDataView, "학사일정": scheduleWorkspaceView, "교육일지 작업실": documentWorkroomView, "공동 교육일지 DEV": documentWorkroomView, "예산 작업실": budgetWorkspaceView, "시간표": timetableView, "교육과정": curriculumView, "전자결재 체험": approvalDemoView, "분야별 공동개발": workstreamView }[tab] ?? (() => departmentWorkspace(tab, state, cloudMode, connected)))();
  const observationEntry = !blockedPage && canOpenPage(tab) && (isDocumentPage(tab) || tab === journalPage && journalAllowed(journalPage))
    ? '<details class="counsel-panel" id="lesson-observation-entry"><summary>수업 행동관찰일지</summary><div id="lesson-observation"></div></details>' : "";
  const foundationContext = inventoryShell || isSchedulePage(tab) || blockedPage || pageOnlyGrant(tab) || !canOpenPage(foundationPage) || ledgerAccess()?.kind==="safety" ? "" : foundationContextView(tab);
  const archiveShortcut = relatedFormsShortcut() + (tab === "공유자료" && canOpenPage(tab) && currentStaffDutyScope()
    ? `<div class="admin-actions"><a class="admin-button" href="${staffDutyArchiveHref}">공유 업무 보관함</a></div>` : "");
  const diagnostic = !cloudMode && (isDocumentPage(tab) || tab === "예산 작업실") ? releaseInspectorView() : "";
  const footer = diagnostic + privacyFooterView(inventoryShell);
  app.classList.remove("admin-menu-open");
  app.innerHTML = `<a href="#main" class="skip">본문 바로가기</a>${administrationTopbar(account, context)}<div class="workspace-shell admin-shell">${administrationNavigation(tab, context, workspacePages)}<div class="workspace-surface admin-content">${previewWarning ? `<div class="demo-banner">${previewWarning}</div>` : ""}${administrationMobileNavigation(tab, context, workspacePages)}${cloudMode && developmentPage && (authUserId || connected || loadingData) ? `<section class="sync-strip" aria-label="공용 자료 상태"><div><strong>개발 공유 자료</strong><p>${escape(syncStatus(lastLoadedAt, loadingData, connected))}</p><small>다른 참여자의 변경은 새로고침으로 확인합니다.</small><details class="sync-help"><summary>초안 · 충돌 · 접근권한 안내</summary><p>정상 조회는 미저장 초안을 보존합니다. 통신 실패 때는 숨겨 보관하고 같은 계정·프로젝트의 권한을 확인한 뒤 복원합니다. 저장 충돌은 최신값을 확인한 뒤 해결합니다. 로그아웃·프로젝트 전환·권한 회수 때는 초안을 비웁니다.</p></details></div><button type="button" id="refresh-shared" ${loadingData || saving || authBusy ? "disabled" : ""}>${loadingData ? "확인 중…" : "최신 공용 자료 확인"}</button></section>` : ""}<div id="notice" tabindex="-1" role="status" aria-live="polite"></div><main id="main" class="admin-page" tabindex="-1" aria-busy="${saving}">${cloudMode && !authUserId && tab === "안내" ? "" : administrationTabs(tab, context)}${!findScreen(tab) && tab !== "안내" ? areaTabs(tab) : ""}${foundationContext}${archiveShortcut}${observationEntry}${content}</main>${footer}</div></div>`;
  showNotice(true);
  bind();
  pruneRestrictedLinks(app);
  syncStageNotifications();
  restoreRouteSearch(searchFocus);
  restoreLibraryTabScroll(previousLibraryScroll);
  // Restore the selected mobile tab horizontally without moving the page vertically.
  for (const [strip, selector] of [[".workflow-track", "[aria-selected=true]"], [".area-tabs", "[aria-current=page]"]] as const) {
    const container = document.querySelector<HTMLElement>(strip);
    const active = container?.querySelector<HTMLElement>(selector);
    if (container && active && container.scrollWidth > container.clientWidth) {
      container.scrollLeft += active.getBoundingClientRect().left - container.getBoundingClientRect().left - (container.clientWidth - active.clientWidth) / 2;
    }
  }
  if (saving) lockMutationControls();
}

const requestIds = new Map<string, string>();
function requestId(key: string) {
  if (!requestIds.has(key)) requestIds.set(key, crypto.randomUUID());
  return requestIds.get(key)!;
}
let saving = false;
function lockMutationControls() {
  mutationControls.disable(
    Array.from(
      document.querySelectorAll<
        | HTMLButtonElement
        | HTMLInputElement
        | HTMLSelectElement
        | HTMLTextAreaElement
      >("#main button,#main input,#main select,#main textarea"),
    ),
  );
  document.querySelector("#main")?.setAttribute("aria-busy", "true");
}
async function save(command: Command, requestKey?: string) {
  if (loadingData) {
    notice = "공용 자료를 확인한 뒤 저장해 주세요.";
    return false;
  }
  if (!writable) {
    notice =
      "저장 불가: 기존 자료를 보존하기 위해 읽기 전용으로 실행 중입니다.";
    return false;
  }
  if (saving) {
    notice = "저장 중입니다. 잠시 기다려 주세요.";
    return false;
  }
  saving = true;
  lockMutationControls();
  notice = "저장 요청을 확인하고 있습니다. 완료될 때까지 입력을 잠시 잠급니다.";
  showNotice();
  let written = false;
  let recoveryFocus: { view: string; generation: number } | undefined;
  const generation = viewGeneration;
  try {
    await repository.execute(command);
    written = true;
    // Release only after the database confirms this logical submission.
    if (generation !== viewGeneration) return false;
    if (requestKey) requestIds.delete(requestKey);
    clearConfirmedDraft(command, taskDrafts, opinionDrafts);
    const loaded = await loadProjectState(generation);
    if (generation !== viewGeneration) return false;
    state = loaded;
    lastLoadedAt = Date.now();
    notice = cloudMode
      ? "공용 개발 DB에 저장하고 다시 조회했습니다."
      : "이 브라우저에 임시저장했습니다. 다른 사람에게 전송되지 않았습니다.";
    return true;
  } catch (error) {
    if (generation !== viewGeneration) return false;
    if (cloud && error instanceof AccessUnavailable) {
      clearPrivateView();
      authUserId = cloud.userId;
      notice = (written ? "저장은 완료됐습니다. " : "") + error.message;
      render();
      recoveryFocus = { view: tab, generation: viewGeneration };
      return false;
    }
    if (cloud && error instanceof AccessRetryable) {
      notice = written
        ? "저장은 성공했지만 다시 조회하지 못했습니다. 중복 등록하지 말고 공용 자료를 다시 불러오세요."
        : error.message;
      hideAfterReadFailure(error);
      render();
      recoveryFocus = { view: tab, generation: viewGeneration };
      return false;
    }
    if (cloud && error instanceof AccessRecheckRequired) {
      try {
        const rechecked = await loadProjectState(generation);
        if (generation !== viewGeneration) return false;
        // A successful access check must not replace unsaved form values or
        // silently advance the revision the user's draft was based on.
        notice = error.message;
        if (command.type === "task" && error instanceof RevisionConflict) {
          const latest = rechecked.tasks.find((task) => task.id === command.id);
          const form = Array.from(
            document.querySelectorAll<HTMLFormElement>("[data-task]"),
          ).find((form) => form.dataset.task === command.id);
          if (
            latest &&
            form &&
            ["coordinator", "developer"].includes(cloud.role)
          ) {
            form.querySelector(".task-conflict")?.remove();
            const panel = document.createElement("div");
            panel.className = "callout task-conflict";
            panel.innerHTML = `<p>입력한 초안은 그대로 있습니다. 최신값을 확인한 뒤 저장 여부를 결정하세요.</p><button type="button" data-check-latest>최신값 확인</button><div data-latest-values hidden><p>서버 버전: ${latest.revision ?? 1}</p><p>작업명: ${escape(latest.title)}</p><p>담당자: ${escape(latest.owner)}</p><p>단계: ${escape(latest.phase)} · 상태: ${escape(latest.status)}</p><p>막힌 사안: ${escape(latest.blocked)}</p></div><button type="button" data-retry-draft disabled>확인한 최신 버전으로 초안 저장</button>`;
            form.append(panel);
            const retry =
              panel.querySelector<HTMLButtonElement>("[data-retry-draft]")!;
            panel.querySelector<HTMLButtonElement>(
              "[data-check-latest]",
            )!.onclick = () => {
              panel.querySelector<HTMLElement>("[data-latest-values]")!.hidden =
                false;
              retry.disabled = false;
            };
            retry.onclick = () => {
              if (saving || generation !== viewGeneration) return;
              form.dataset.retryRevision = String(latest.revision ?? 1);
              panel.remove();
              form.requestSubmit();
            };
          }
        }
      } catch (checkError) {
        if (generation !== viewGeneration) return false;
        if (checkError instanceof AccessUnavailable) {
          clearPrivateView();
          authUserId = cloud.userId;
          notice = checkError.message;
          render();
          recoveryFocus = { view: tab, generation: viewGeneration };
        } else {
          notice =
            "저장 권한을 다시 확인하지 못했습니다. 연결을 확인하고 공용 자료를 다시 불러오세요.";
          if (checkError instanceof AccessRetryable) {
            hideAfterReadFailure(checkError);
            render();
            recoveryFocus = { view: tab, generation: viewGeneration };
          }
        }
      }
      return false;
    }
    notice = written
      ? "저장은 성공했지만 다시 조회하지 못했습니다. 중복 등록하지 말고 공용 자료를 다시 불러오세요."
      : cloudMode
        ? (error as Error).message
        : "임시저장에 실패했습니다. 입력 내용을 복사해 보관해 주세요.";
    return false;
  } finally {
    saving = false;
    syncVerifiedPagePolicy();
    mutationControls.release();
    document
      .querySelectorAll<HTMLButtonElement>("#reload-data,#refresh-shared")
      .forEach((button) => {
        button.disabled = loadingData || authBusy || logoutFailed;
      });
    document.querySelector("#main")?.setAttribute("aria-busy", "false");
    if (
      recoveryFocus &&
      tab === recoveryFocus.view &&
      viewGeneration === recoveryFocus.generation &&
      !document.activeElement?.closest(".admin-search")
    ) {
      (
        document.querySelector<HTMLButtonElement>(
          "#reload-data:not(:disabled),#refresh-shared:not(:disabled)",
        ) ?? document.querySelector<HTMLElement>("#main")
      )?.focus();
    }
  }
}
function focusFeedbackAction(
  id: string,
  action: "status" | "review",
  result?: string,
) {
  const card = Array.from(
    document.querySelectorAll<HTMLElement>("[data-feedback-card]"),
  ).find((card) => card.dataset.feedbackCard === id);
  if (!card || card.hidden) {
    document.querySelector<HTMLElement>("#feedback-count")?.focus();
    return;
  }
  const control =
    action === "status"
      ? card.querySelector<HTMLSelectElement>("[data-feedback-status]")
      : Array.from(
          card.querySelectorAll<HTMLButtonElement>("[data-verify]"),
        ).find((button) => button.dataset.result === result);
  (control ?? card).focus();
}
function visibleShellNotice() {
  if (!connected && (notice.startsWith("참여 승인 대기 ·") || notice.startsWith("기관 연결 확인 ·") || notice === checkingMembershipNotice)) return "";
  if (!authUserId && notice === guestArchiveNotice && (tab === "안내" || isAccountEntryPage(tab))) return "";
  if ((isAccountEntryPage(tab) || isManagementPage() || tab === "구매·물품" || tab === libraryPage || (isStaffDutyPage() || tab === "알림") && !!currentStaffDutyScope()) && (notice === checkingMembershipNotice || notice === confirmedMembershipNotice) &&
      connected) return "";
  return notice;
}
function showNotice(rendering = false) {
  if (sessionShielded() || confirmationScreen) return;
  syncShellNotice(visibleShellNotice(), rendering);
}
function hideAfterReadFailure(error: unknown) {
  if (!(error instanceof AccessRetryable)) { updateHistory.clear(); roadmapSheet.clear(); }
  if (error instanceof AccessRetryable) { journal.suspend(); documents.suspend(); foundationLibrary.suspend(); leaveWorkspace.suspend(); hrWorkspace.suspend(); staffDirectoryWorkspace.suspend(); commonStaffDuty.suspend(); operations.suspend(); smartInventory.suspend(); people.suspend(); peopleLifecycle.suspend(); }
  else { officialDraftWorkspace.clear(); journal.clear(); documents.disconnect(); foundationIntake.clearPrivate(); foundationLibrary.disconnect(); leaveWorkspace.disconnect(); hrWorkspace.clearPrivate(); staffDirectoryWorkspace.clearPrivate(); commonStaffDuty.clearPrivate(); operations.disconnect(); people.disconnect(); peopleLifecycle.disconnect(); peopleWorkspace.clearPrivate(); operationsEvidence?.invalidate(); educationOperations.clearPrivate(); inventoryOperations.clearPrivate(); }
  writable = false;
  connected = false;
  lastLoadedAt = null;
  if (error instanceof AccessRetryable) {
    if (taskDrafts.size || opinionDrafts.size)
      draftRecovery.hold(verifiedDraftScope.user, verifiedDraftScope.project, {
        tasks: taskDrafts,
        opinions: opinionDrafts,
      });
    taskDrafts = new TaskDrafts();
    opinionDrafts = new OpinionDrafts();
    if (draftRecovery.pending)
      notice +=
        " 미저장 초안은 이 창의 메모리에 숨겨 보관했습니다. 같은 계정·프로젝트의 권한을 다시 확인하면 복원합니다. 새로고침하거나 창을 닫지 마세요.";
  } else {
    draftRecovery.clear();
    verifiedDraftScope = { user: "", project: "" };
    taskDrafts.clear();
    opinionDrafts.clear();
  }
  state = emptyState();
  identity = cloud?.userId || "미로그인";
  authUserId = cloud?.userId || "";
}
function needsSharedPageRead(page: string) {
  const policy = currentPagePolicy();
  return !!policy && !cloud?.accountAccess && sharedTablesForPage(policy, page).join(",") !== loadedTables;
}

async function loadProjectState(generation: number, verified?: RolePageAccessSnapshot | null): Promise<State> {
  if (!cloud) return repository.load();
  return cloud.load(async scope => {
    const status = rolePages.state();
    if (status.scope?.projectId !== scope.projectId || status.scope.userId !== scope.userId) await rolePages.connect(scope);
    else if (status.phase !== "ready" || !verified || lastVerifiedPages !== verified ||
             verified.actorId !== scope.userId || verified.projectId !== scope.projectId) await rolePages.refresh();
    const policy = rolePages.state().snapshot;
    if (generation !== viewGeneration || policy?.actorId !== scope.userId || policy.projectId !== scope.projectId) return [];
    const tables = cloud?.accountAccess ? [] : sharedTablesForPage(policy, tab);
    loadedTables = tables.join(",");
    return tables;
  });
}
function reload(verified?: RolePageAccessSnapshot | null, firstAccess = false): Promise<void> {
  if (sessionShielded() || confirmationScreen) return Promise.resolve();
  const loading = reloadProject(verified, firstAccess).finally(() => {
    if (activeProjectReload === loading) activeProjectReload = null;
  });
  activeProjectReload = loading;
  return loading;
}
async function reloadProject(verified: RolePageAccessSnapshot | null | undefined, firstAccess: boolean) {
  journal.suspend(); documents.suspend();
  leaveWorkspace.suspend();
  hrWorkspace.suspend();
  staffDirectoryWorkspace.suspend();
  commonStaffDuty.suspend();
  foundationLibrary.suspend();
  operations.suspend();
  smartInventory.suspend();
  people.suspend();
  peopleLifecycle.suspend();
  accountAccess.suspend();
  operatorAccess.suspend();
  const generation = ++viewGeneration;
  const enteringWork = !connected && (authBusy || !!restrictedStage() || firstAccess);
  loadingData = true;
  render();
  try {
    if (connectionError) throw new Error(connectionError);
    // Warm only the calendar code during sign-in. Its mount and all reads
    // still require a verified project, actor and page permission.
    if (isStaffDutyPage()) void import("./shared-staff-duty").catch(() => {});
    const loaded = await loadProjectState(generation, verified);
    if (generation !== viewGeneration) return;
    state = loaded;
    lastLoadedAt = Date.now();
    writable = true;
    if (cloud) {
      if (
        verifiedDraftScope.user &&
        (verifiedDraftScope.user !== cloud.userId ||
          verifiedDraftScope.project !== cloud.projectId)
      ) {
        taskDrafts.clear();
        opinionDrafts.clear();
      }
      const recovered = draftRecovery.recover(cloud.userId, cloud.projectId);
      if (recovered) {
        taskDrafts = recovered.tasks;
        opinionDrafts = recovered.opinions;
      }
      verifiedDraftScope = { user: cloud.userId, project: cloud.projectId };
      identity = cloud.userId;
      authUserId = cloud.userId;
      connected = true;
      if (notice === "프로젝트 자료를 불러오는 중입니다.") notice = confirmedMembershipNotice;
      const inventoryReturn = requestedInventoryTab(window.location.search, "account");
      if (tab === "내 계정" && new URLSearchParams(window.location.search).get("returnPage") === "operations-library") {
        tab = libraryPage;
        history.replaceState(history.state, "", pageUrl(window.location.href, tab));
      } else if (tab === "내 계정" && inventoryReturn) {
        tab = "구매·물품";
        history.replaceState(history.state, "", inventoryAddress(window.location.href, "operations-inventory", inventoryReturn));
      } else if (tab === "안내" || isAccountEntryPage(tab) && enteringWork) {
        const policy = currentPagePolicy();
        const home = cloud.businessAccess ? businessHomePages[cloud.businessAccess.role]
          : policy?.role === "operator" && policy.canManage ? businessHomePages.director
          : policy?.role === "instructor" ? businessHomePages.instructor : businessHomePages.staff;
        tab = policy && policy.workScope !== "library-inventory" && canOpenPage(home) && withinBusinessScope(home) ? home : "안내";
        history.replaceState(history.state, "", pageUrl(window.location.href, tab));
      }
      if (isStaffDutyPage()) {
        const scope = currentStaffDutyWorkspaceScope();
        if (scope) commonStaffDuty.connect(scope);
      }
      appliedPageSettings = policySignature(currentPagePolicy());
      projectWorkspacesReady = !!currentPagePolicy() && canOpenPage(tab) && withinBusinessScope(tab);
      if (projectWorkspacesReady) {
        if (!cloud.accountAccess && canOpenPage("교육일지 작업실")) documents.connect({ userId: cloud.userId, projectId: cloud.projectId }, cloud.role);
        else documents.disconnect();
        if ((canOpenPage(foundationPage) || isManagedDocumentPage()) && (!cloud.accountAccess || cloud.accountAccess.permissions.documents.read)) foundationLibrary.connect({ userId: cloud.userId, projectId: cloud.projectId }, cloud.role === "coordinator");
        else foundationLibrary.disconnect();
        if (!isTeacherAccount()) {
          operations.connect({ userId: cloud.userId, projectId: cloud.projectId }, isOperationsPage() && tab !== "구매·물품" && tab !== libraryPage || needsDirectoryContext() || needsReviewDirectoryContext() || needsDraftLedgerContext() || needsEvaluationData());
          smartInventory.connect({ userId: cloud.userId, projectId: cloud.projectId }, tab === "구매·물품" && hasInventoryWorkspaceAccess());
          people.connect({ userId: cloud.userId, projectId: cloud.projectId }, isPeoplePage() && isOperationsPage() || needsDirectoryContext() || needsReviewDirectoryContext() || needsDraftDirectoryContext() || isOperationsEducation() && (!!currentPermissions()?.instructors.read || tab === "예비수강신청" && !!currentPermissions()?.learners.read) || needsEvaluationData() && !!currentPermissions()?.instructors.read);
          peopleLifecycle.connect({ userId: cloud.userId, projectId: cloud.projectId }, isPeoplePage() && isOperationsPage() || needsDirectoryContext());
        }
        if (tab === leavePage) void leaveWorkspace.connect({ userId: cloud.userId, projectId: cloud.projectId });
        if (isHrPage()) hrWorkspace.connect({ userId: cloud.userId, projectId: cloud.projectId });
        if (isStaffDirectoryPage()) staffDirectoryWorkspace.connect({ userId: cloud.userId, projectId: cloud.projectId });
      } else {
        discardRestrictedWorkspaces();
      }
      accountAccess.connectActor(cloud.userId, false);
      accountAccess.selectProject(cloud.projectId);
      if (projectWorkspacesReady && (isManagementPage() || needsDirectoryContext())) void accountAccess.loadAdmin(cloud.projectId);
      else if (projectWorkspacesReady && isTeacherProgramsPage()) void accountAccess.loadPrograms(cloud.projectId);
      else void accountAccess.refresh();
      if (!["coordinator", "developer"].includes(cloud.role))
        taskDrafts.clear();
    }
  } catch (error) {
    if (generation !== viewGeneration) return;
    notice = (error as Error).message;
    if (cloudMode) {
      hideAfterReadFailure(error);
      if (error instanceof EmailConfirmationRequired) {
        tab = "내 계정";
        history.replaceState(history.state, "", pageUrl(window.location.href, tab));
      } else if (authInitializing && !callback.present && !authUserId && error instanceof AccessUnavailable)
        notice = guestArchiveNotice;
    } else {
      writable = false;
      connected = false;
      lastLoadedAt = null;
      notice += " 가상 기본자료를 읽기 전용으로 표시합니다.";
    }
  }
  if (generation !== viewGeneration) return;
  if (cloud?.userId && accountAccess.selectedActor !== cloud.userId) accountAccess.connectActor(cloud.userId);
  else if (cloud?.userId && !connected) { accountAccess.selectProject(null); void accountAccess.refresh(); }
  else if (cloud && !cloud.userId) accountAccess.disconnect();
  loadingData = false;
  // History may have moved while the previous route's scoped data was loading.
  if (connected && canOpenPage(tab) && withinBusinessScope(tab) && needsSharedPageRead(tab)) {
    await reload();
    return;
  }
  render();
  if (isDocumentPage(tab) && documents.mounted && canOpenPage(tab) && withinBusinessScope(tab) && connected) await documents.refresh();
}
function restrictedStage(): AuthGuidanceStage | null {
  if (connected || !authUserId || authUserId !== cloud?.userId) return null;
  if (cloud.applicationState !== "pending" && cloud.applicationState !== "unlinked") return null;
  const { phase, entry } = accountAccess.state();
  if (phase === "ready" && entry?.actorId === authUserId)
    return entry.projects.length ? null : entry.requests.some(request => request.status === "pending") ? "approval-pending" : "request-needed";
  return cloud.applicationState === "pending" ? "approval-pending" : "request-needed";
}
// Revalidate on navigation even if the destination uses the same data collections.
// Concurrent clicks share the controller read; only the latest intent may open a page.
async function verifyNavigation(id: number): Promise<boolean> {
  const scope = rolePages.state().scope;
  if (!scope || scope.userId !== authUserId) return false;
  checkingNavigation = id;
  try {
    while (id === navigationSequence && connected && scope.userId === authUserId) {
      // Reload temporarily clears project/role details. Wait for the selected
      // institution before reading its policy or mounting destination readers.
      if (activeProjectReload) {
        await activeProjectReload;
        continue;
      }
      if (cloud?.projectId !== scope.projectId) return false;
      const generation = viewGeneration;
      const read = await rolePages.refresh();
      if (generation !== viewGeneration) continue;
      const state = rolePages.state();
      return id === navigationSequence && connected && scope.userId === authUserId &&
        cloud.projectId === scope.projectId && state.scope?.userId === scope.userId &&
        state.scope.projectId === scope.projectId && (read || !state.busy && !state.snapshot);
    }
    return false;
  } finally {
    if (checkingNavigation === id) checkingNavigation = 0;
  }
}
function navigateShell(page: string, shortcut = false) {
  void navigateWorkspace(page, "", false, false, shortcut);
}
function navigateFromButton(event: MouseEvent, button: HTMLElement) {
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  void navigateWorkspace(button.dataset.go || "안내", "", false, false, false, undefined, button.dataset.term);
}
async function navigateWorkspace(page: string, sampleTarget = "", inventoryScan = false, openReview = false, shortcut = false, academicDate?: string, timetableTerm?: string) {
  if (sessionShielded() || confirmationScreen) return;
  if (page === "기관·기준정보") page = "기관·조직";
  if (!workspacePages.includes(page)) return;
  if (saving || authBusy) {
    notice = "진행 중인 요청이 끝난 뒤 화면을 이동해 주세요.";
    showNotice();
    return;
  }
  const entry = ++navigationSequence;
  pendingWorkspacePage = "";
  routeSearchDraft = null;
  const restricted = restrictedStage();
  if (restricted && page !== "안내" && !isAccountEntryPage(page)) {
    showAuthGuidance(restricted);
    return;
  }
  const switchTerm = page === "시간표" && timetableTerm !== undefined &&
    (timetableTerm === "2027-1") !== (new URLSearchParams(location.search).get("term") === "2027-1");
  if ((page !== tab || switchTerm) && isOperationsEducation() && !educationOperations.leave()) return;
  if (page !== tab && tab === "급간식 기록" && !mealsWorkspace.leave()) return;
  if (page !== tab && tab === "강사비" && !instructorPaymentWorkspace.leave()) return;
  if (page !== tab && tab === "기안하기" && !officialDraftWorkspace.leave()) return;
  if (page !== tab && (ledgerSession?.leave?.() === false || !canLeaveFormEdit())) return;
  if (page !== tab && isPeoplePage() && !peopleWorkspace.leave()) return;
  if (page !== tab && ["내 계정", "계정 생성"].includes(tab) && (!accountEntryWorkspace.leave() || !pageRequests.leave() || !accountPasswordWorkspace.leave())) return;
  if (page !== tab && isManagementPage() && (!pageSettingsWorkspace.leave() || !accountManagementWorkspace.leave() || !operatorWorkspace.leave() || !pageRequests.leave())) return;
  if (page !== tab && isTeacherProgramsPage() && !teacherProgramsWorkspace.leave()) return;
  if (page !== tab && isOrganizationPage() && !organizationWorkspace.leave()) return;
  if (page !== tab && tab === "구매·물품" && !inventoryOperations.leave()) return;
  if (page !== tab && isSchedulePage(tab) && !academicSchedule.leave()) return;
  if (page !== tab && isDocumentPage(tab) && (!journal.canLeave() || !await documents.leave())) return;
  if (page !== tab && tab === leavePage && !await leaveWorkspace.leave()) return;
  if (page !== tab && isHrPage() && !hrWorkspace.leave()) return;
  if (page !== tab && isStaffDirectoryPage() && !staffDirectoryWorkspace.leave()) return;
  if (page !== tab && isStaffDutyPage() && !commonStaffDuty.leave()) return;
  if (page !== tab && tab === foundationPage) {
    if (!foundationLibrary.leave()) return;
    foundationIntake.leave();
  }
  const verify = connected && cloud && !isAccountEntryPage(page);
  if (entry !== navigationSequence || verify && !await verifyNavigation(entry)) return;
  const verified = verify ? currentPagePolicy() : null;
  if (shortcut && (!canOpenPage(page) || !withinBusinessScope(page))) { render(); return; }
  if (page !== tab || isLegacyPlanning() || switchTerm) {
    const destination = new URL(pageUrl(window.location.href, page));
    destination.searchParams.delete("tool");
    if (page === "시간표") {
      if (timetableTerm === "2027-1") destination.searchParams.set("term", "2027-1");
      else destination.searchParams.delete("term");
    }
    if (page === "학사일정" && validDate(academicDate)) destination.searchParams.set("date", academicDate);
    if (shortcut && page === staffDutyPage) destination.searchParams.set("dutyView", "personal");
    if (shortcut && page === "구매·물품") destination.searchParams.set("inventory", "home");
    if (openReview && page === "사용자·권한" && verified?.canManage) destination.searchParams.set("permissionTab", "review");
    if (inventoryScan && page === "구매·물품") destination.searchParams.set("inventory", "scan");
    history.pushState(null, "", destination.href);
  } else if (shortcut && page === "구매·물품" && inventoryOperations.mounted && canOpenPage(page) && withinBusinessScope(page)) {
    inventoryOperations.openWorkspaceTab("home");
    return;
  } else if (isStaffDutyPage() && currentStaffDutyScope()) {
    document.querySelector<HTMLButtonElement>("#shared-duty-view-calendar")?.click();
  }
  legacyPlanningTool = false;
  if (page !== journalPage) journal.clear();
  tab = page;
  if (connected && (!projectWorkspacesReady || needsSharedPageRead(page)) && currentPagePolicy() && canOpenPage(page) && withinBusinessScope(page)) {
    await reload(verified);
    focusNavigationTarget(entry, document.querySelector<HTMLElement>("#main"));
    return;
  }
  if (tab === leavePage && canOpenPage(tab) && withinBusinessScope(tab) && connected && !loadingData && !authBusy && cloud) void leaveWorkspace.connect({ userId: cloud.userId, projectId: cloud.projectId });
  if (!administrationContext().verified) previewBusinessRole = roleForDashboard(page) || previewBusinessRole;
  selected =
    page === "샘플 검토" && Object.hasOwn(targets, sampleTarget)
      ? sampleTarget
      : "";
  render();
  focusNavigationTarget(entry, document.querySelector<HTMLElement>("#main"));
  if (isDocumentPage(tab) && documents.mounted && canOpenPage(tab) && withinBusinessScope(tab) && connected && !loadingData && !authBusy) void documents.refresh();
}
const formPending=()=>formsSession?.host.querySelector<HTMLElement>('[data-wf-edit][data-dirty=true],dialog.wf-pdf-modal[open][data-dirty=true],[data-wf-edit][data-busy=true],dialog.wf-pdf-modal[open][data-busy=true]');
function canLeaveFormEdit(){
  const editor=formPending();
  return !editor||editor.dataset.busy!=="true"&&window.confirm("저장하지 않은 서식 내용을 버리고 이동할까요?");
}
function hasUnfinishedPortalWork(reason: "leave" | "logout" = "leave") {
  const readingOwnStatus = reason === "logout" && isAccountEntryPage(tab) && !connected && !!authUserId &&
    accountAccess.selectedActor === authUserId && accountAccess.refreshingEntryOnly;
  return roadmapSheet.hasPendingWork || updateHistory.hasPendingWork || pageRequests.hasPendingWork || accountPasswordWorkspace.hasPendingWork || mealsWorkspace.hasPendingWork || instructorPaymentWorkspace.hasPendingWork ||
    evaluationWorkspace.hasPendingWork || meetingWorkspace.hasPendingWork || officialDraftWorkspace.hasPendingWork || ledgerSession?.pending?.() || !!formPending() ||
    taskDrafts.size || opinionDrafts.size || draftRecovery.pending ||
    journal.hasPendingWork || documents.hasPendingWork || leaveWorkspace.hasPendingWork || hrWorkspace.hasPendingWork ||
    staffDirectoryWorkspace.hasPendingWork || commonStaffDuty.hasPendingWork || hasUnsavedTimetable() ||
    hasUnsavedCurriculum() || academicSchedule.hasPendingWork || foundationIntake.hasPendingWork ||
    foundationLibrary.hasPendingWork || operations.hasPendingWork || people.hasPendingWork ||
    peopleLifecycle.hasPendingWork || (accountAccess.hasPendingWork && !readingOwnStatus) || operatorAccess.hasPendingWork ||
    accountEntryWorkspace.hasPendingWork || pageSettingsWorkspace.hasPendingWork || accountManagementWorkspace.hasPendingWork ||
    operatorWorkspace.hasPendingWork || peopleWorkspace.hasPendingWork || educationOperations.hasPendingWork ||
    inventoryOperations.hasPendingWork;
}
window.addEventListener("beforeunload", (event) => {
  if (hasUnfinishedPortalWork()) {
    event.preventDefault();
    event.returnValue = "";
  }
});
window.addEventListener("popstate", async () => {
  if (sessionShielded() || confirmationScreen) return;
  if (mobileBackStack.pop()) return;
  if (ledgerSession?.leave?.() === false || !canLeaveFormEdit()) { history.pushState(null,"",activePageUrl()); return; }
  resendOnly = false;
  const entry = ++navigationSequence;
  pendingWorkspacePage = "";
  routeSearchDraft = null;
  const requestedHref = window.location.href;
  const destinationHref = normalizeScheduleUrl(normalizeLegacyInventoryUrl(requestedHref, operationalInventory));
  const destination = pageFromUrl(destinationHref);
  if (["내 계정", "계정 생성"].includes(tab) && (!accountEntryWorkspace.leave() || !pageRequests.leave() || !accountPasswordWorkspace.leave()) || isManagementPage() && (!pageSettingsWorkspace.leave() || !accountManagementWorkspace.leave() || !operatorWorkspace.leave() || !pageRequests.leave()) || isTeacherProgramsPage() && !teacherProgramsWorkspace.leave() || isOrganizationPage() && !organizationWorkspace.leave()) { history.pushState(null, "", activePageUrl()); return; }
  if (isHrPage() && !hrWorkspace.leave()) { history.pushState(null, "", activePageUrl()); return; }
  if (isStaffDutyPage() && !commonStaffDuty.leave()) { history.pushState(null, "", activePageUrl()); return; }
  if (isStaffDirectoryPage() && !staffDirectoryWorkspace.leave()) { history.pushState(null, "", activePageUrl()); return; }
  if (tab === leavePage && !await leaveWorkspace.leave()) { history.pushState(null, "", pageUrl(window.location.href, tab)); return; }
  if (tab === "급간식 기록" && !mealsWorkspace.leave() || tab === "강사비" && !instructorPaymentWorkspace.leave() || tab === "기안하기" && !officialDraftWorkspace.leave() || isPeoplePage() && !peopleWorkspace.leave() || isOperationsEducation() && !educationOperations.leave() || tab === "구매·물품" && !inventoryOperations.leave()) { history.pushState(null, "", activePageUrl()); return; }
  if (tab === foundationPage) {
    if (!foundationLibrary.leave()) { history.pushState(null, "", activePageUrl()); return; }
    foundationIntake.leave();
  }
  if (isSchedulePage(tab) && !academicSchedule.leave()) { history.pushState(null, "", activePageUrl()); return; }
  if (isDocumentPage(tab) && (!journal.canLeave() || !await documents.leave())) { history.pushState(null, "", activePageUrl()); return; }
  const verify = connected && cloud && !isAccountEntryPage(destination);
  if (entry !== navigationSequence || verify && !await verifyNavigation(entry)) return;
  const verified = verify ? currentPagePolicy() : null;
  if (destinationHref !== requestedHref && window.location.href === requestedHref)
    history.replaceState(history.state, "", destinationHref);
  legacyPlanningTool = new URL(window.location.href).searchParams.get("tool") === "browser";
  if (destination !== journalPage) journal.clear();
  tab = destination;
  if (connected && (!projectWorkspacesReady || needsSharedPageRead(tab)) && currentPagePolicy() && canOpenPage(tab) && withinBusinessScope(tab)) { await reload(verified); return; }
  if (tab === leavePage && canOpenPage(tab) && withinBusinessScope(tab) && connected && !loadingData && !authBusy && cloud) void leaveWorkspace.connect({ userId: cloud.userId, projectId: cloud.projectId });
  if (!administrationContext().verified) previewBusinessRole = roleForDashboard(tab) || previewBusinessRole;
  selected = "";
  render();
  const start = tab === "사업 설계 · start.md" ? startIdFromHash(window.location.hash) : "";
  const focus = start ? document.querySelector<HTMLElement>(`#start-${start} > summary`) : document.querySelector<HTMLElement>("#main");
  focusNavigationTarget(entry, focus);
  if (isDocumentPage(tab) && documents.mounted && canOpenPage(tab) && withinBusinessScope(tab) && connected && !loadingData && !authBusy) void documents.refresh();
});
window.addEventListener("hashchange", () => {
  if (isWorkflowPage(tab)) {
    const area = areaFor(tab);
    if (area?.steps.some((_, i) => window.location.hash === `#step-${area.id}-${i + 1}`)) render();
    return;
  }
  if (tab !== "사업 설계 · start.md") return;
  const id = startIdFromHash(window.location.hash);
  const detail = id ? document.getElementById(`start-${id}`) : null;
  if (detail instanceof HTMLDetailsElement) {
    detail.open = true;
    detail.querySelector("summary")?.focus();
  }
});
function bindWorkspacePicker() {
  const picker = app.querySelector<HTMLSelectElement>("#workspace-route");
  const go = app.querySelector<HTMLButtonElement>("#workspace-go");
  if (!picker || !go) return;
  if (pendingWorkspacePage) {
    if (Array.from(picker.options).some(option => option.value === pendingWorkspacePage)) picker.value = pendingWorkspacePage;
    else pendingWorkspacePage = "";
  }
  picker.onchange = () => { pendingWorkspacePage = picker.value; };
  go.onclick = () => { void navigateWorkspace(picker.value); };
}
function bindOperationsNavigation(host: HTMLElement) {
  if (host.dataset.navigationBound === "true") return;
  host.dataset.navigationBound = "true";
  host.addEventListener("click", event => {
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-go]") : null;
    if (!target || target.closest(".admin-mobile-nav") || !host.contains(target) || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    void navigateWorkspace(target.dataset.go || "안내");
  });
}
let stopCalendarRefresh: (() => void) | undefined;

function calendarSource(host: HTMLElement): AcademicCalendarSource | undefined {
  const scope = currentStaffDutyScope(), client = cloud?.client;
  if (!client || !scope || !canOpenPage("학사일정") || !withinBusinessScope("학사일정")) return;
  const active = () => {
    const current = currentStaffDutyScope();
    return host.isConnected && !sessionShielded() && cloud?.client === client &&
      current?.userId === scope.userId && current.projectId === scope.projectId &&
      canOpenPage("학사일정") && withinBusinessScope("학사일정");
  };
  return {
    key: scope.projectId + ":" + scope.userId,
    active,
    read: (start, end) => readCalendar(client, scope, active, start, end),
    save: event => saveCalendarEvent(client, scope, active, event),
    saveHoliday: change => saveHolidayCorrection(client, scope, active, change),
  };
}

function bindAcademicCalendar() {
  const schedule = app.querySelector<HTMLElement>("#academic-schedule");
  if (schedule && isSchedulePage(tab)) {
    const source = calendarSource(schedule);
    academicSchedule.mount(schedule, tab, source);
    if (source) stopCalendarRefresh = watchCalendarRefresh(() => {
      if (source.active()) void academicSchedule.refresh();
    });
    return;
  }
  const host = app.querySelector<HTMLElement>("[data-academic-month]");
  if (!host || !canOpenPage("학사일정") || !withinBusinessScope("학사일정")) return;
  const source = calendarSource(host);
  let version = 0;
  const update = async () => {
    const request = ++version;
    const today = dashboardLeaveToday();
    const [year, month] = today.split("-").map(Number);
    const first = today.slice(0,7) + "-01";
    const last = new Date(Date.UTC(year,month,0)).toISOString().slice(0,10);
    let events: InstitutionEvent[] = [], failed = false, holidayData: HolidayData | undefined;
    try {
      if (source) ({events, holidayData} = await source.read(first,last));
    } catch { failed = true; }
    if (request !== version || !host.isConnected || source && !source.active()) return;
    const focused = host.querySelector<HTMLElement>(":focus")?.dataset.academicDate;
    host.innerHTML = monthPreview(today, events, failed, holidayData);
    if (focused && validDate(focused)) host.querySelector<HTMLElement>('[data-academic-date="' + focused + '"]')?.focus({ preventScroll: true });
  };
  host.onclick = event => {
    if (!(event.target instanceof Element)) return;
    if (event.target.closest("[data-retry-month]")) { void update(); return; }
    const date = event.target.closest<HTMLElement>("[data-academic-date]")?.dataset.academicDate;
    if (!validDate(date) || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    void navigateWorkspace("학사일정", "", false, false, false, date);
  };
  stopCalendarRefresh = watchCalendarRefresh(() => { if (host.isConnected) void update(); });
  if (source) void update();
}

function bind() {
  stopCalendarRefresh?.();
  stopCalendarRefresh = undefined;
  bindPrivacyNotice(app);
  if (connected && (!canOpenPage(tab) || !withinBusinessScope(tab) || !currentPagePolicy() && !isAccountEntryPage(tab))) {
    bindAdministrationShell(app, administrationContext(), workspacePages, navigateShell, () => {}, tab);
    bindOperationsNavigation(app.querySelector<HTMLElement>(".workspace-shell")!);
    const accountNav = app.querySelector<HTMLElement>(".account-nav");
    if (accountNav) bindOperationsNavigation(accountNav);
    bindWorkspacePicker();
    const retry = app.querySelector<HTMLButtonElement>("#role-page-retry");
    if (retry) retry.onclick = () => { void reload(); };
    return;
  }
  bindReleaseInspector();
  const adminContext = administrationContext();
  bindAdministrationScreen(app);
  const formsHost = app.querySelector<HTMLElement>("#work-forms");
  const ledgerHost = app.querySelector<HTMLElement>("#office-ledger");
  if (ledgerHost && !ledgerSession) mountLedger(ledgerHost);
  if (formsHost && !formsSession) mountForms(formsHost);
  const personalLeave = app.querySelector<HTMLElement>("[data-director-leave]");
  const leaveStatus = app.querySelector<HTMLElement>("[data-director-leave-status]");
  if (personalLeave && leaveStatus && cloud && connected && !isTeacherAccount()) {
    const { projectId, userId, client } = cloud;
    const current = () => personalLeave.isConnected && connected && cloud?.projectId === projectId && cloud?.userId === userId;
    leaveStatus.textContent = "연차 확인 중…";
    void new SupabaseLeaveRepository(client).load({ projectId, userId }).then(snapshot => {
      if (!current()) return;
      const today = dashboardLeaveToday();
      const grant = snapshot.grants.find(row => row.userId === userId && row.periodStart <= today && row.periodEnd >= today);
      const balance = leaveBalance(grant, snapshot.requests.filter(row => row.userId === userId));
      if (!balance) {
        leaveStatus.textContent = "";
        return;
      }
      const values = [balance.availableUnits, balance.usedUnits, balance.reservedUnits];
      personalLeave.querySelectorAll("[data-leave-value]").forEach((el, index) => {
        el.textContent = `${formatLeaveDays(values[index])}일`;
      });
      leaveStatus.textContent = "잔여는 승인된 사용 예정분을 뺀 신청 가능 일수입니다.";
    }).catch(() => {
      if (current()) leaveStatus.textContent = "본인 연차 현황을 조회할 수 없습니다.";
    });
  }
  const attendanceCount = app.querySelector<HTMLElement>("[data-director-attendance]");
  if (attendanceCount && cloud && connected && currentPermissions()?.learners.read
    && currentPermissions()?.enrollments.read && operations.state().phase === "ready") {
    const { projectId, userId } = cloud;
    void cloud.client.rpc("portal_attendance_today_count", { p_project_id: projectId, p_actor_id: userId })
      .then(({ data, error }) => {
        if (!attendanceCount.isConnected || !connected || cloud?.userId !== userId || cloud?.projectId !== projectId) return;
        attendanceCount.textContent = error
          ? (error.code === "PGRST202" ? "원장 연결 전" : "조회 불가")
          : typeof data === "number" ? `${data}명` : "확정 기록 없음";
      });
  }
  if(tab === "만족도·모니터링"){const host=app.querySelector<HTMLElement>("#evaluation-workspace");if(host)evaluationWorkspace.mount(host);}
  if (tab === "로드맵") {
    const host = app.querySelector<HTMLElement>("#roadmap-sheet-root");
    if (host && sheetScope()) roadmapSheet.mount(host,cloud?.client??null,sheetScope,state.tasks);
  }
  if (tab === updateHistoryPage) {
    const host = app.querySelector<HTMLElement>(".update-history");
    if (host && (!cloudMode || !loadingData)) updateHistory.mount(host);
  }
  if(tab === "회의 관리"){const host=app.querySelector<HTMLElement>("#meeting-workspace");if(host)meetingWorkspace.mount(host);}
  attendancePlan.bind(app);
  if(tab === "급간식 기록") {const host=app.querySelector<HTMLElement>("#meals-workspace");if(host)mealsWorkspace.mount(host);if(cloud&&connected&&currentPermissions()?.learners.read)people.connect({userId:cloud.userId,projectId:cloud.projectId});}
  if(tab === "강사비") { const host=app.querySelector<HTMLElement>("#instructor-payment-workspace");if(host)instructorPaymentWorkspace.mount(host); }
  if(tab === "기안하기") { const host=app.querySelector<HTMLElement>("#official-draft-workspace");if(host)officialDraftWorkspace.mount(host); }
  const counselingButtons = app.querySelectorAll<HTMLButtonElement>("[data-counseling-section]");
  const counselingTitle = app.querySelector("#counseling-section-title");
  const counselingDescription = app.querySelector("#counseling-section-description");
  const counselingDescriptions = [
    "신청 현황, 희망 과목 및 등록 안내를 한 곳에서 관리합니다.",
    "대기 정보를 불러와 등록에 필요한 사항과 증빙서류를 확인합니다.",
    "동의 여부와 활용 범위, 작성 및 변경 이력을 관리합니다.",
    "학습자 중심 면담과 직원 전용 사정 기록을 관리합니다.",
    "등록 이후의 교육과 상담 이력을 학습자별로 확인합니다.",
    "담당 학습자의 상담기록과 추후 조치를 관리합니다.",
    "학습자의 성장과 교육 지원에 관한 관찰기록을 관리합니다.",
    "학습자와 협의한 목표, 지원방법과 경과를 기록합니다.",
    "교육지원 목표 평가, 사후관리 및 재등록 이력을 확인합니다.",
    "검사 자료의 원본과 교육지원 참고사항을 관리합니다.",
  ];
  const waitlistHost = app.querySelector<HTMLElement>("#waitlist-application");
  const pendingCounseling = app.querySelector<HTMLElement>("#counseling-pending");
  if (waitlistHost) mountWaitlist(waitlistHost, () => {
    const projectId = import.meta.env.VITE_WAITLIST_PROJECT_ID || cloud?.projectId;
    return cloud && projectId ? { client: cloud.client, projectId } : null;
  });
  const managementHost = app.querySelector<HTMLElement>("#waitlist-management");
  const registrationHost = app.querySelector<HTMLElement>("#registration-management");
  const consentHost = app.querySelector<HTMLElement>("#consent-management");
  const initialCounselingHost = app.querySelector<HTMLElement>("#initial-counseling-management");
  const learnerCardHost = app.querySelector<HTMLElement>("#learner-card-management");
  const journalHost = app.querySelector<HTMLElement>("#counseling-journal-management");
  const observationHost = app.querySelector<HTMLElement>("#behavior-observation-management");
  const supportHost = app.querySelector<HTMLElement>("#education-support-plan-management");
  const reviewHost = app.querySelector<HTMLElement>("#education-review-management");
  const assessmentHost = app.querySelector<HTMLElement>("#assessment-material-management");
  let closeAssessment: ReturnType<typeof mountAssessmentMaterials>;
  let closeReview: ReturnType<typeof mountEducationReview>;
  let closeSupport: ReturnType<typeof mountEducationSupportPlan>;
  let closeObservation: ReturnType<typeof mountBehaviorObservation>;
  const observationScope = () => cloud && connected && authUserId === cloud.userId
    ? {client:cloud.client,projectId:cloud.projectId,userId:cloud.userId} : null;
  const lessonEntry = app.querySelector<HTMLDetailsElement>("#lesson-observation-entry");
  if (lessonEntry) lessonEntry.addEventListener("toggle", () => {
    const host = lessonEntry.querySelector<HTMLElement>("#lesson-observation");
    if (lessonEntry.open && host && !host.hasChildNodes()) mountBehaviorObservation(host, observationScope, {lesson:true});
  });
  let closeJournal: ReturnType<typeof mountCounselingJournal>;
  let closeLearnerCard: ReturnType<typeof mountLearnerCard> | undefined;
  let closeInitialCounseling: ReturnType<typeof mountInitialCounseling>;
  const staffScope = () => cloud && connected && authUserId === cloud.userId && !isTeacherAccount()
    ? {client:cloud.client,projectId:cloud.projectId,userId:cloud.userId} : null;
  let showRegistration: ReturnType<typeof mountRegistrationManagement>;
  let showConsent: ReturnType<typeof mountConsentManagement>;
  function openConsent(applicationId: string) {
    const button = Array.from(counselingButtons).find(item => item.querySelector(".counsel-nav-label")?.textContent === "동의서 관리");
    if (button) selectCounseling(button, applicationId);
  }
  function openCardRecord(area: "registration" | "consent" | "counseling" | "network" | "waitlist", id: string) {
    const titles = { registration: "등록원서", consent: "동의서 관리", counseling: "초기상담 및 사정", network: "초기상담 및 사정" };
    const button = Array.from(counselingButtons).find(item =>
      area === "waitlist" ? item.dataset.counselingSection === "0"
        : area === "registration" ? item.dataset.counselingSection === "1" : item.querySelector(".counsel-nav-label")?.textContent === titles[area]);
    if (button) selectCounseling(button, id, true, area === "network");
  }
  function selectCounseling(button: HTMLButtonElement, applicationId?: string, readExisting = false, initialNetwork = false) {
    counselingButtons.forEach(item => item.removeAttribute("aria-current"));
    button.setAttribute("aria-current", "page");
    const label = button.querySelector(".counsel-nav-label")?.textContent ?? "";
    if (counselingTitle) counselingTitle.textContent = label;
    if (counselingDescription) counselingDescription.textContent = counselingDescriptions[Number(button.dataset.counselingSection)] ?? "";
    const waitlistSelected = button.dataset.counselingSection === "0";
    const registrationSelected = button.dataset.counselingSection === "1";
    const consentSelected = label === "동의서 관리";
    if (waitlistHost) waitlistHost.hidden = !waitlistSelected;
    if (managementHost) {
      managementHost.hidden = !waitlistSelected;
      if (waitlistSelected) managementHost.dispatchEvent(new CustomEvent("waitlist-refresh", {detail: readExisting ? applicationId : undefined}));
    }
    if (registrationHost) {
      registrationHost.hidden = !registrationSelected;
      if (registrationSelected) {
        if (showRegistration) showRegistration(applicationId, readExisting);
        else showRegistration = mountRegistrationManagement(registrationHost, staffScope, applicationId, openConsent, readExisting);
      }
    }
    if (consentHost) {
      consentHost.hidden = !consentSelected;
      if (consentSelected) {
        if (showConsent) showConsent(applicationId);
        else showConsent = mountConsentManagement(consentHost, staffScope, applicationId);
      }
    }
    const initialSelected = label === "초기상담 및 사정";
    if (initialCounselingHost) {
      initialCounselingHost.hidden = !initialSelected;
      if (initialSelected && !closeInitialCounseling) closeInitialCounseling = mountInitialCounseling(initialCounselingHost, staffScope, applicationId, initialNetwork);
      if (!initialSelected && closeInitialCounseling) {
        closeInitialCounseling();
        closeInitialCounseling = undefined;
      }
    }
    const learnerSelected = label === "학습자 통합카드";
    if (learnerCardHost) {
      learnerCardHost.hidden = !learnerSelected;
      if (learnerSelected && !closeLearnerCard) closeLearnerCard = mountLearnerCard(learnerCardHost, staffScope, openCardRecord);
      if (!learnerSelected && closeLearnerCard) {
        closeLearnerCard();
        closeLearnerCard = undefined;
      }
    }
    const journalSelected = label === "상담일지";
    if (journalHost) {
      journalHost.hidden = !journalSelected;
      if (journalSelected && !closeJournal) {
        closeJournal = mountCounselingJournal(journalHost, staffScope, (id, network) => openCardRecord(network ? "network" : "counseling", id));
      }
      if (!journalSelected && closeJournal) {
        closeJournal();
        closeJournal = undefined;
      }
    }
    const observationSelected = label === "행동관찰일지";
    if (observationHost) {
      observationHost.hidden = !observationSelected;
      if (observationSelected && !closeObservation)
        closeObservation = mountBehaviorObservation(observationHost, staffScope, {openInitial:id=>openCardRecord("counseling",id)});
      if (!observationSelected && closeObservation) {
        closeObservation();
        closeObservation = undefined;
      }
    }
    const supportSelected = label === "개인별 교육지원계획";
    if (supportHost) {
      supportHost.hidden = !supportSelected;
      if (supportSelected && !closeSupport) closeSupport = mountEducationSupportPlan(supportHost, staffScope);
      if (!supportSelected && closeSupport) {
        closeSupport();
        closeSupport = undefined;
      }
    }
    const reviewSelected = label === "평가 및 사후관리";
    if (reviewHost) {
      reviewHost.hidden = !reviewSelected;
      if (reviewSelected && !closeReview) closeReview = mountEducationReview(reviewHost, staffScope);
      if (!reviewSelected && closeReview) {
        closeReview();
        closeReview = undefined;
      }
    }
    const assessmentSelected = label === "검사 및 관련 자료";
    if (assessmentHost) {
      assessmentHost.hidden = !assessmentSelected;
      if (assessmentSelected && !closeAssessment) closeAssessment = mountAssessmentMaterials(assessmentHost, staffScope);
      if (!assessmentSelected && closeAssessment) {
        closeAssessment();
        closeAssessment = undefined;
      }
    }
    if (pendingCounseling) pendingCounseling.hidden = waitlistSelected || registrationSelected || consentSelected || initialSelected || learnerSelected || journalSelected || observationSelected || supportSelected || reviewSelected || assessmentSelected;
  }
  if (managementHost) mountWaitlistManagement(managementHost, staffScope, id => {
    const registrationButton = [...Array.from(counselingButtons)].find(button => button.dataset.counselingSection === "1");
    if (registrationButton) selectCounseling(registrationButton, id);
  });
  counselingButtons.forEach(button => {
    button.onclick = () => selectCounseling(button);
  });
  bindAdministrationShell(app, adminContext, workspacePages, navigateShell, focus => {
    if (adminContext.verified) return;
    previewStaffFocus = focus;
    render();
    document.querySelector<HTMLSelectElement>("#admin-staff-focus")?.focus();
  }, tab);
  const skip = document.querySelector<HTMLAnchorElement>(".skip");
  if (skip) skip.onclick = event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    document.getElementById("main")?.focus();
  };
  const currentArea = areaFor(tab);
  const selectWorkflowStep = (index: number) => {
    if (!currentArea || !isWorkflowPage(tab) || saving || authBusy) return;
    const url = new URL(window.location.href);
    url.hash = `step-${currentArea.id}-${index + 1}`;
    if (url.href !== window.location.href) history.pushState(null, "", url.href);
    render();
    document.getElementById(`step-tab-${currentArea.id}-${index + 1}`)?.focus();
  };
  document.querySelectorAll<HTMLButtonElement>("[data-workflow-step]").forEach(button => {
    button.onclick = () => selectWorkflowStep(Number(button.dataset.workflowStep) - 1);
    button.onkeydown = event => {
      if (!currentArea) return;
      const index = Number(button.dataset.workflowStep) - 1;
      const next = event.key === "ArrowRight" ? (index + 1) % currentArea.steps.length : event.key === "ArrowLeft" ? (index + currentArea.steps.length - 1) % currentArea.steps.length : event.key === "Home" ? 0 : event.key === "End" ? currentArea.steps.length - 1 : -1;
      if (next >= 0) { event.preventDefault(); selectWorkflowStep(next); }
    };
  });
  document.querySelectorAll<HTMLAnchorElement>("[data-workflow-start]").forEach(link => {
    link.onclick = event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      if (saving || authBusy) return;
      const id = startIdFromHash(link.hash);
      if (!id) return;
      const url = new URL(pageUrl(window.location.href, "사업 설계 · start.md"));
      url.hash = `start-${id}`;
      history.pushState(null, "", url.href);
      tab = "사업 설계 · start.md";
      pendingWorkspacePage = "";
      render();
      document.querySelector<HTMLElement>(`#start-${id} > summary`)?.focus();
    };
  });
  const brand = document.querySelector<HTMLAnchorElement>(".brand");
  if (brand)
    brand.onclick = (event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
        return;
      event.preventDefault();
      navigateWorkspace("안내");
    };
  if (tab === "분야별 공동개발") bindWorkstreams(render);
  if (tab === "전자결재 체험") bindApprovalDemo(render);
  if (isDocumentPage(tab)) {
    const host = document.querySelector<HTMLElement>("#document-workroom");
    const preview = () => {
      if (!host?.isConnected || tab !== journalPage) return;
      if (cloud && connected && !cloud.accountAccess && ["coordinator", "developer"].includes(cloud.role) && currentPermissions()?.programs.read)
        operations.connect({ userId: cloud.userId, projectId: cloud.projectId });
      documents.mount(host, false);
    };
    if (host && tab === "공동 교육일지 DEV") documents.mount(host, true);
    else if (host && cloud && !collaborationPreview && journalAllowed(journalPage)) {
      host.innerHTML = '<section id="structured-journal"></section>';
      journal.mount(host.firstElementChild as HTMLElement, { client: cloud.client, userId: cloud.userId, projectId: cloud.projectId,
        instructorId: cloud.accountAccess?.mode === "instructor" ? cloud.accountAccess.instructorId : undefined },
        !cloud.accountAccess ? preview : undefined);
    } else if (host && (!cloudMode || collaborationPreview && !cloud?.accountAccess)) preview();
  }
  if (tab === leavePage) { const host = document.querySelector<HTMLElement>("#leave-workspace"); if (host) leaveWorkspace.mount(host); }
  if (tab === "예산 작업실") bindBudgetWorkspace(render);
  if (tab === "시간표" && isLegacyPlanning()) bindTimetable(render);
  if (tab === "교육과정" && isLegacyPlanning()) bindCurriculum(render);
  if (cloud && connected && tab === "강사비" && currentPermissions()?.instructors.read && currentPermissions()?.programs.read) { operations.connect({userId:cloud.userId,projectId:cloud.projectId});people.connect({userId:cloud.userId,projectId:cloud.projectId}); }
  if (cloud && (needsDraftLedgerContext() || needsEvaluationData())) operations.connect({ userId: cloud.userId, projectId: cloud.projectId });
  if (cloud && (needsDraftDirectoryContext() || needsEvaluationData() && !!currentPermissions()?.instructors.read)) people.connect({ userId: cloud.userId, projectId: cloud.projectId });
  if (isOperationsPage()) {
    if (cloud && connected && tab !== "구매·물품" && tab !== libraryPage) operations.connect({ userId: cloud.userId, projectId: cloud.projectId });
    if (isPeoplePage()) {
      if (cloud && connected) { people.connect({ userId: cloud.userId, projectId: cloud.projectId }); peopleLifecycle.connect({ userId: cloud.userId, projectId: cloud.projectId }); }
      const host = document.querySelector<HTMLElement>("#people-workspace");
      if (host) { peopleWorkspace.mount(host, peopleKind()); bindOperationsNavigation(host); }
    } else if (isOperationsEducation()) {
      if (cloud && connected && (currentPermissions()?.instructors.read || tab === "예비수강신청" && currentPermissions()?.learners.read)) people.connect({ userId: cloud.userId, projectId: cloud.projectId });
      const host = document.querySelector<HTMLElement>("#operations-education");
      if (host) { educationOperations.mount(host, tab as "교육과정" | "교육생" | "수강배정" | "예비수강신청" | "시간표"); bindOperationsNavigation(host); }
    } else if (tab === libraryPage) {
      const host = document.querySelector<HTMLElement>("#operations-library");
      if (host) mountLibrary(host);
    } else {
      const host = document.querySelector<HTMLElement>("#operations-inventory");
      if (host) { inventoryOperations.mount(host); bindOperationsNavigation(host); }
    }
  }
  bindAccountControls();
  if (isManagementPage() && cloud && connected && cloud.role === "coordinator") {
    if (needsReviewDirectoryContext()) {
      const scope = { userId: cloud.userId, projectId: cloud.projectId };
      operations.connect(scope); people.connect(scope);
    }
    accountAccess.connectActor(cloud.userId, false); void accountAccess.loadAdmin(cloud.projectId);
    operatorAccess.connect({ userId: cloud.userId, projectId: cloud.projectId });
    const settingsHost = document.querySelector<HTMLElement>("#role-page-access-workspace");
    if (settingsHost) {
      pageSettingsWorkspace.mount(settingsHost, cloud.projectId);
      pageRequests.mount();
      const historyHost = settingsHost.querySelector<HTMLElement>("#account-change-history");
      if (historyHost) mountAccountChangeHistory(historyHost, cloud.client, authUserId, cloud.projectId);
    }
    const operatorHost = document.querySelector<HTMLElement>("#operator-access-workspace");
    if (operatorHost) { operatorWorkspace.mount(operatorHost, cloud.projectId); bindOperationsNavigation(operatorHost); }
    const host = document.querySelector<HTMLElement>("#account-access-workspace");
    if (host) { accountManagementWorkspace.mount(host, cloud.projectId); bindOperationsNavigation(host); }
    if (settingsHost) accountReview.mount(settingsHost, authUserId, cloud.projectId);
  }
  if (isTeacherProgramsPage() && cloud && connected) {
    void accountAccess.loadPrograms(cloud.projectId);
    const host = document.querySelector<HTMLElement>("#teacher-programs-workspace");
    if (host) {
      teacherProgramsWorkspace.mount(host, cloud.projectId);
      bindOperationsNavigation(host);
      if (["교육과정", "수강배정"].includes(tab)) {
        const assessment = document.createElement("details");
        assessment.className = "counsel-panel";
        const summary = document.createElement("summary");
        summary.textContent = "담당 과목 교육 평가";
        const mount = document.createElement("div");
        assessment.append(summary,mount);
        host.after(assessment);
        assessment.addEventListener("toggle", () => {
          if (assessment.open && !mount.hasChildNodes()) mountEducationReview(mount, observationScope);
        });
      }
    }
    if (host && !host.parentElement?.querySelector("[data-teacher-support-summary]")) {
      const supportHost = document.createElement("div");
      supportHost.dataset.teacherSupportSummary = "";
      host.after(supportHost);
      const scope = {client:cloud.client,projectId:cloud.projectId};
      const actor = cloud.userId;
      mountTeacherSupportSummaries(supportHost, scope, () => !!cloud && connected && cloud.userId === actor &&
        authUserId === actor && cloud.projectId === scope.projectId && isTeacherProgramsPage());
    }
  }
  if (needsDirectoryContext() && cloud) {
    const scope = { userId: cloud.userId, projectId: cloud.projectId };
    operations.connect(scope); people.connect(scope); peopleLifecycle.connect(scope); void accountAccess.loadAdmin(cloud.projectId);
    const host = document.querySelector<HTMLElement>("#organization-workspace");
    if (host) { organizationWorkspace.mount(host); bindOperationsNavigation(host); }
  }
  if (isManagedDocumentPage()) {
    const host = document.querySelector<HTMLElement>("#foundation-library");
    if (host) {
      if (cloud && connected) foundationLibrary.connect({ userId: cloud.userId, projectId: cloud.projectId });
      foundationLibrary.mount(host);
    }
  }
  if (isHrPage()) { if (cloud && connected) hrWorkspace.connect({ userId: cloud.userId, projectId: cloud.projectId }); const host = document.querySelector<HTMLElement>("#hr-workspace"); if (host) hrWorkspace.mount(host, "trip"); }
  if (isStaffDirectoryPage()) { if (cloud && connected) staffDirectoryWorkspace.connect({ userId: cloud.userId, projectId: cloud.projectId }); const host = document.querySelector<HTMLElement>("#staff-directory-workspace"); if (host) staffDirectoryWorkspace.mount(host); }
  if (isStaffDutyPage()) {
    const host = document.querySelector<HTMLElement>("#common-staff-duty-workspace");
    const scope = currentStaffDutyWorkspaceScope();
    if (scope && host && !loadingData) {
      commonStaffDuty.connect(scope); commonStaffDuty.mount(host);
    }
  }
  bindAcademicCalendar();
  if (tab === foundationPage) {
    const host = document.querySelector<HTMLElement>("#foundation-intake");
    if (host) foundationIntake.mount(host, {
      navigate: page => { void navigateWorkspace(page); },
      openDocuments: async (files, context) => {
        const user = authUserId, project = cloud?.projectId || "";
        await navigateWorkspace("공동 교육일지 DEV");
        const until = Date.now() + 10000;
        while (tab === "공동 교육일지 DEV" && documents.mounted && !documents.canImportFiles && Date.now() < until && authUserId === user && (cloud?.projectId || "") === project) {
          await new Promise(resolve => setTimeout(resolve, 30));
        }
        if (tab !== "공동 교육일지 DEV" || !documents.mounted || authUserId !== user || (cloud?.projectId || "") !== project) return false;
        return documents.importFiles(files, context);
      },
      saveDocuments: async (files, entries) => {
        if (!cloud || !connected) { notice = "로그인과 프로젝트 참여를 확인한 뒤 보관함에 등록할 수 있습니다. 준비한 자료는 이 창에 유지합니다."; showNotice(); return false; }
        return foundationLibrary.uploadBatch(files, entries);
      },
    });
    const libraryHost = document.querySelector<HTMLElement>("#foundation-library");
    if (libraryHost) foundationLibrary.mount(libraryHost);
  }
  document.querySelectorAll<HTMLButtonElement>("[data-foundation-bundle]").forEach(button => {
    button.onclick = async event => {
      event.preventDefault();
      const bundle = button.dataset.foundationBundle || "";
      if (!foundationBundleById(bundle)) return;
      await navigateWorkspace(foundationPage);
      if (tab === foundationPage) foundationIntake.setBundle(bundle);
    };
  });
  bindWorkspacePicker();
  app.querySelectorAll<HTMLAnchorElement>("[data-inventory-quick-scan]").forEach(link => {
    link.onclick = event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      void navigateWorkspace("구매·물품", "", true);
    };
  });
  const reviewLink = document.querySelector<HTMLAnchorElement>("[data-admin-review]");
  if (reviewLink) reviewLink.onclick = event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    void navigateWorkspace("사용자·권한", "", false, true);
  };
  document.querySelectorAll<HTMLElement>("[data-go]").forEach((button) => {
    if (button.closest(".admin-mobile-nav,#people-workspace,#operations-education,#operations-inventory,#operations-library,#account-entry-workspace,#account-access-workspace,#operator-access-workspace,#teacher-programs-workspace,#organization-workspace")) return;
    button.onclick = event => navigateFromButton(event, button);
  });
  const identitySelect = document.querySelector<HTMLSelectElement>("#identity");
  if (identitySelect) identitySelect.onchange = (e) => {
    identity = (e.target as HTMLSelectElement).value;
    taskDrafts.clear();
    opinionDrafts.clear();
    selected = "";
    render();
  };
  bindTaskForms();
}

function bindAccountControls() {
  bindEntryGuide(app);
  if (["내 계정", "계정 생성"].includes(tab)) {
    if (cloud && authUserId) accountAccess.connectActor(authUserId);
    const center = document.querySelector<HTMLElement>(".account-center");
    if (center) {
      accountCenter.mount(center);
      if (connected) pageRequests.mount();
    }
    const passwordHost = document.querySelector<HTMLElement>("#account-password-workspace");
    if (passwordHost && authUserId && cloud && !logoutFailed) {
      accountPasswordWorkspace.connect(authUserId);
      accountPasswordWorkspace.mount(passwordHost);
    } else if (passwordHost) accountPasswordWorkspace.clear();
    const host = document.querySelector<HTMLElement>("#account-entry-workspace");
    if (host) { accountEntryWorkspace.mount(host); bindOperationsNavigation(host); }
  }
  document
    .querySelectorAll<HTMLButtonElement>("#reload-data,#refresh-shared")
    .forEach((button) => {
      button.disabled = saving || loadingData || authBusy || logoutFailed;
      button.onclick = async () => {
        if (saving || loadingData || authBusy || logoutFailed) return;
        notice = "";
        const initiatingView = tab;
        const initiatingGeneration = viewGeneration;
        await reload();
        if (
          tab === initiatingView &&
          viewGeneration === initiatingGeneration + 1 &&
          !document.activeElement?.closest(".admin-search")
        )
          (
            document.querySelector<HTMLButtonElement>("#refresh-shared") ??
            document.querySelector<HTMLButtonElement>("#reload-data") ??
            document.querySelector<HTMLElement>("#main")
          )?.focus();
      };
    });
  for (const [id, mode] of [
    ["show-login", false],
    ["show-signup", true],
  ] as const) {
    const button = document.getElementById(id);
    if (button)
      button.onclick = () => {
        if (authBusy) return;
        notice = "";
        if (resendOnly) {
          resendOnly = false;
          render();
          app.querySelector<HTMLInputElement>("#login-form [name=email]")?.focus();
          return;
        }
        navigateWorkspace(mode ? "계정 생성" : "내 계정");
        document
          .querySelector<HTMLInputElement>(mode ? "#signup-name" : "#login-form [name=email]")
          ?.focus();
      };
  }
  const emailInput = document.querySelector<HTMLInputElement>(
    ".auth-panel [name=email]",
  );
  if (emailInput?.form?.id === "login-form")
    emailInput.oninput = () => {
      authEmail = emailInput.value;
    };
  const remember = document.querySelector<HTMLInputElement>("#remember-email");
  if (remember)
    remember.onchange = () => {
      rememberEmail = remember.checked;
      if (!rememberEmail && !saveRememberedEmail(emailStorage, "", false)) {
        notice =
          "저장한 이메일을 지우지 못했습니다. 브라우저의 사이트 데이터 설정을 확인해 주세요.";
        showNotice();
      } else if (!rememberEmail) forget?.remove();
    };
  const forget = document.getElementById("forget-email");
  if (forget)
    forget.onclick = () => {
      rememberEmail = false;
      authEmail = "";
      if (emailInput) emailInput.value = "";
      if (remember) remember.checked = false;
      const cleared = saveRememberedEmail(emailStorage, "", false);
      if (cleared) forget.remove();
      notice = cleared
        ? "이 기기의 저장한 이메일을 지웠습니다."
        : "저장한 이메일을 지우지 못했습니다. 브라우저의 사이트 데이터 설정을 확인해 주세요.";
      showNotice();
      emailInput?.focus();
    };
  const toggle = document.getElementById("toggle-password");
  if (toggle)
    toggle.onclick = () => {
      const field = document.querySelector<HTMLInputElement>("#auth-password");
      if (!field) return;
      const visible = field.type === "password";
      field.type = visible ? "text" : "password";
      toggle.setAttribute("aria-pressed", String(visible));
      toggle.title = visible ? "비밀번호 숨기기" : "비밀번호 보기";
      toggle.setAttribute("aria-label", toggle.title);
    };
  const resend = document.querySelector<HTMLButtonElement>("#resend-confirmation");
  if (resend && emailInput) {
    updateResendTimer(resend, authBusy);
    resend.onclick = async () => {
      if (!cloud || !resend.isConnected || authBusy || authUserId || cloud.userId || secondsBeforeResend()) return;
      const email = emailInput.value.trim();
      if (!email || email.length > 254 || !emailInput.validity.valid) {
        const message = document.getElementById("confirmation-result")!;
        message.textContent = resendOnly ? "가입한 이메일 주소를 정확히 입력해 주세요." : "로그인할 때 쓰는 이메일 칸에 가입한 이메일 주소를 입력해 주세요.";
        emailInput.setAttribute("aria-invalid", "true");
        emailInput.setAttribute("aria-describedby", message.id);
        emailInput.addEventListener("input", () => {
          message.textContent = "";
          emailInput.removeAttribute("aria-invalid");
          if (resendOnly) emailInput.setAttribute("aria-describedby", "confirmation-help");
          else emailInput.removeAttribute("aria-describedby");
        }, { once: true });
        emailInput.focus();
        return;
      }
      const generation = viewGeneration;
      authEmail = email;
      authBusy = sendingConfirmation = true;
      notice = "";
      waitBeforeResend();
      render();
      // Resend never signs in, creates a user, or sends a password or profile.
      // Unknown and already verified addresses receive the same public answer.
      let answer = resendGuidance;
      const offline = "요청 결과를 확인하지 못했습니다. 메일함과 연결 상태를 확인한 뒤 다시 시도하세요.";
      try {
        const { error } = await cloud.client.auth.resend({
          type: "signup", email, options: { emailRedirectTo: signupRedirect(window.location.origin) },
        });
        if (error && (isAuthRetryableFetchError(error) || (error.status ?? 0) >= 500)) answer = offline;
      } catch {
        answer = offline;
      } finally {
        waitBeforeResend();
        authBusy = sendingConfirmation = false;
        if (authUserId) {
          // Another tab signed in while Auth was busy. Recheck that actor.
          void reload();
        } else {
          render();
          const result = document.getElementById("confirmation-result");
          if (result && generation === viewGeneration) {
            result.textContent = answer;
            result.focus();
          }
        }
      }
    };
  }
  const signup = document.querySelector<HTMLFormElement>("#signup-form");
  if (signup) {
    bindSignupPhone(signup);
    const readSignupDraft = () => {
      const form = new FormData(signup);
      return {
        email: String(form.get("email") ?? ""),
        name: String(form.get("signupName") ?? ""),
        phone: String(form.get("signupPhone") ?? ""),
        kind: String(form.get("signupKind") ?? ""),
      };
    };
    const reportInvalidField = (field: HTMLElement) => {
      const message = notice;
      showNotice();
      showSignupValidation(message, field, () => {
        if (notice === message) {
          notice = "";
          showNotice();
        }
      });
    };
    signup.oninput = () => { signupDraft = readSignupDraft(); };
    signup.onsubmit = async (event) => {
      event.preventDefault();
      if (authBusy || !cloud) return;
      signupDraft = readSignupDraft();
      const profileResult = validateSignupProfile(signupDraft);
      if (!profileResult.ok) {
        notice = profileResult.message;
        const name = { name: "signupName", phone: "signupPhone", kind: "signupKind" }[profileResult.field];
        reportInvalidField(signup.querySelector<HTMLElement>(`[name=${name}]`)!);
        return;
      }
      const emailField = signup.querySelector<HTMLInputElement>("[name=email]")!;
      const email = emailField.value.trim();
      if (!email || email.length > 254 || !emailField.validity.valid) {
        notice = "올바른 이메일 주소를 입력해 주세요.";
        reportInvalidField(emailField);
        return;
      }
      const password =
        signup.querySelector<HTMLInputElement>("[name=password]")!;
      const confirm = signup.querySelector<HTMLInputElement>("[name=confirm]")!;
      const passwordValidation = validateNewPassword(password.value, confirm.value);
      if (passwordValidation) {
        const short = Array.from(password.value).length < MIN_PASSWORD_LENGTH;
        notice = short ? passwordValidation : confirm.value
          ? "비밀번호가 일치하지 않습니다. 다시 입력해 주세요."
          : "비밀번호 확인란에 같은 비밀번호를 입력해 주세요.";
        if (short) password.value = "";
        confirm.value = "";
        reportInvalidField(short ? password : confirm);
        return;
      }
      authBusy = true;
      clearPrivateView();
      cloud.invalidate();
      notice = "가입 요청 확인 중입니다. 잠시 기다려 주세요.";
      const pending = cloud.client.auth.signUp({
        email,
        password: password.value,
        options: {
          emailRedirectTo: signupRedirect(window.location.origin),
          data: signupProfileMetadata(profileResult.profile),
        },
      });
      password.value = confirm.value = "";
      render();
      let serverCriteriaError: "password" | "email" | null = null;
      let signupGuidance: AuthGuidanceStage | null = null;
      try {
        const { data, error } = await pending;
        if (error && error.code !== "user_already_exists" && error.code !== "email_exists") {
          if (error.status === 429 || isAuthRetryableFetchError(error)) waitBeforeResend();
          notice = isAuthRetryableFetchError(error)
            ? "가입 응답을 확인하지 못했습니다. 먼저 메일함을 확인한 뒤 연결 상태를 확인하고 다시 시도해 주세요."
            : error.code === "email_address_not_authorized"
              ? "현재 이메일 발송 설정으로 이 주소에 확인 메일을 보낼 수 없습니다. 담당자에게 메일 발송 설정 확인을 요청해 주세요."
              : error.status === 429
                ? "요청이 많습니다. 잠시 기다린 후 다시 시도해 주세요."
                : "가입 요청을 완료하지 못했습니다. 입력 조건과 연결 상태를 확인하고 다시 시도해 주세요. 이미 가입했다면 이메일 확인 후 로그인해 주세요.";
          if ((error.status ?? 0) >= 500) {
            notice = "가입 요청을 확인하지 못했습니다. 메일함을 확인한 뒤, 인증 메일이 오지 않으면 교육원에 문의해 주세요. 061-372-8396";
          } else if (error.code === "weak_password") {
            notice = `비밀번호 기준을 충족하지 못했습니다. ${MIN_PASSWORD_LENGTH}자 이상의 다른 비밀번호를 입력해 주세요.`;
            serverCriteriaError = "password";
          } else if (error.code === "email_address_invalid") {
            notice = "가입 가능한 이메일 주소를 입력해 주세요.";
            serverCriteriaError = "email";
          }
        } else {
          authEmail = email;
          signupDraft = undefined;
          waitBeforeResend();
          signupGuidance = data.session ? null : "signup-sent";
          if (tab === "계정 생성") {
            tab = "내 계정";
            pendingWorkspacePage = "";
            history.replaceState(null, "", pageUrl(window.location.href, tab));
          }
          notice = inboxGuidance;
          if (data.session) {
            // Unexpected auto-confirm config still cannot grant a membership.
            authUserId = data.session.user.id;
            await reload();
          }
        }
      } catch {
        notice =
          "가입 응답을 확인하지 못했습니다. 먼저 메일함을 확인한 뒤 연결 상태를 확인하고 다시 시도해 주세요.";
      } finally {
        authBusy = false;
        render();
        const invalidField = serverCriteriaError && !authUserId
          ? document.querySelector<HTMLElement>(`#signup-form [name=${serverCriteriaError}]`) : null;
        if (invalidField) reportInvalidField(invalidField);
        else if (signupGuidance) showAuthGuidance(signupGuidance, signupGuidance === "signup-sent" ? "#login-form [name=email]" : "#main");
      }
    };
  }
  const login = document.querySelector<HTMLFormElement>("#login-form");
  if (login)
    login.onsubmit = async (e) => {
      e.preventDefault();
      if (authBusy || !cloud) return;
      if (resendOnly) {
        resend?.click();
        return;
      }
      const email = login
        .querySelector<HTMLInputElement>("[name=email]")!
        .value.trim();
      authEmail = email;
      const saved = saveRememberedEmail(emailStorage, email, rememberEmail);
      const storageWarning = saved
        ? ""
        : " 이 기기의 이메일 저장 설정을 적용하지 못했습니다. 브라우저의 사이트 데이터 설정을 확인해 주세요.";
      const field = login.querySelector<HTMLInputElement>("[name=password]")!;
      authBusy = true;
      cloud.invalidate();
      clearPrivateView(!authUserId);
      notice = "로그인 확인 중입니다.";
      // Credentials are used only by the SDK call; never log, persist, or interpolate them.
      let loginGuidance: AuthGuidanceStage | null = null;
      const pending = cloud.client.auth.signInWithPassword({
        email,
        password: field.value,
      });
      field.value = "";
      render();
      try {
        const { data, error } = await pending;
        if (error || !data.user) {
          if (error?.code === "email_not_confirmed") loginGuidance = "verify-required";
          notice =
            error?.code === "email_not_confirmed"
              ? "이메일 확인이 필요합니다. 가장 최근 메일에서 ‘계정인증’을 누른 뒤 다시 로그인해 주세요."
              : "로그인하지 못했습니다. 이메일·비밀번호 또는 연결 상태를 확인해 주세요.";
          authUserId = "";
        } else {
          authUserId = data.user.id;
          notice = "";
          await reload();
          if (cloud.applicationState === "unverified") loginGuidance = "verify-required";
        }
      } catch {
        notice = "로그인하지 못했습니다. 연결 상태를 확인해 주세요.";
        authUserId = "";
      } finally {
        authBusy = false;
        notice += storageWarning;
        render();
        if (loginGuidance) showAuthGuidance(loginGuidance, loginGuidance === "verify-required" ? "#auth-password" : "#main");
        else if (!authUserId) document.querySelector<HTMLInputElement>("#auth-password")?.focus();
      }
    };
  const project = document.querySelector<HTMLSelectElement>("#project-select");
  if (project)
    project.onchange = async () => {
      if (!cloud || !project.isConnected || project.disabled || loadingData || !project.value) return;
      try {
        const firstAccess = !connected;
        if (!journal.canLeave()) { project.value = cloud.projectId; return; }
        cloud.selectProject(project.value);
        clearPrivateView();
        notice = "프로젝트 자료를 불러오는 중입니다.";
        render();
        await reload(undefined, firstAccess);
      } catch {
        notice = "허용되지 않은 프로젝트입니다.";
        render();
      }
    };
}

function bindTaskForms() {
  document.querySelectorAll<HTMLFormElement>("[data-task]").forEach((form) => {
    const task = state.tasks.find((t) => t.id === form.dataset.task);
    if (!task) return;
    const draft = taskDrafts.get(task.id);
    if (draft) {
      form.dataset.draftRevision = String(draft.revision);
      for (const [name, value] of Object.entries(draft.values)) {
        const field = form.elements.namedItem(name) as
          | HTMLInputElement
          | HTMLSelectElement
          | null;
        if (field) field.value = value;
      }
      const marker = document.createElement("p");
      marker.className = "draft-notice";
      marker.textContent =
        "이 탭의 미저장 초안을 복원했습니다. 새로고침·로그아웃·프로젝트 전환·권한 회수 시 지워집니다.";
      form.prepend(marker);
    }
    form.addEventListener("input", () => {
      const data = new FormData(form);
      taskDrafts.remember(task, {
        title: String(data.get("title")),
        phase: String(data.get("phase")),
        owner: String(data.get("owner")),
        status: String(data.get("status")) as Status,
        blocked: String(data.get("blocked")),
      });
    });
    form.onsubmit = async (e) => {
      e.preventDefault();
      const data = new FormData(form);
      const task = state.tasks.find((t) => t.id === form.dataset.task)!;
      const patch = {
        title: String(data.get("title")).trim(),
        owner: String(data.get("owner")).trim(),
        phase: String(data.get("phase")),
        status: String(data.get("status")) as Status,
        blocked: String(data.get("blocked")).trim(),
      };
      if (!patch.title || !patch.owner) {
        notice = "작업명과 담당자를 입력해 주세요.";
        showNotice();
        return;
      }
      const revision = Number(
        form.dataset.retryRevision ??
          form.dataset.draftRevision ??
          taskDrafts.get(task.id)?.revision ??
          task.revision ??
          1,
      );
      delete form.dataset.retryRevision;
      if (
        await save({
          type: "task",
          id: task.id,
          revision,
          patch,
        })
      ) {
        taskDrafts.remove(task.id);
        openTaskId = task.id;
        render();
        Array.from(document.querySelectorAll<HTMLFormElement>("[data-task]"))
          .find((el) => el.dataset.task === task.id)
          ?.querySelector<HTMLButtonElement>("button[type=submit]")
          ?.focus();
      } else showNotice();
    };
  });
  document.querySelectorAll<HTMLElement>("[data-task-queue]").forEach(
    (button) =>
      (button.onclick = () => {
        taskFilters = emptyTaskFilters();
        if (button.dataset.taskQueue === "blocked")
          taskFilters.blockedOnly = true;
        if (button.dataset.taskQueue === "review") taskFilters.status = "검수";
        if (button.dataset.taskQueue === "unfinished")
          taskFilters.unfinishedOnly = true;
        navigateWorkspace("작업 보드");
      }),
  );
  document
    .querySelectorAll<HTMLButtonElement>("[data-feedback-queue]")
    .forEach((button) => {
      button.onclick = () => {
        feedbackFilters = { ...emptyFeedbackFilters(), unfinishedOnly: true };
        navigateWorkspace("제안·검수");
      };
    });
  document.querySelectorAll<HTMLElement>("[data-phase-queue]").forEach(
    (button) =>
      (button.onclick = () => {
        taskFilters = {
          ...emptyTaskFilters(),
          phase: button.dataset.phaseQueue!,
        };
        navigateWorkspace("작업 보드");
      }),
  );
  for (const [attribute, page, cardAttribute] of [
    ["openDecision", "결정사항", "decisionCard"],
    ["openFeedback", "제안·검수", "feedbackCard"],
  ]) {
    const kebab = attribute.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());
    document.querySelectorAll<HTMLElement>(`[data-${kebab}]`).forEach(
      (button) =>
        (button.onclick = () => {
          const id = button.dataset[attribute];
          if (page === "제안·검수") feedbackFilters = emptyFeedbackFilters();
          navigateWorkspace(page);
          const card = Array.from(
            document.querySelectorAll<HTMLElement>(".card"),
          ).find((el) => el.dataset[cardAttribute] === id);
          card?.focus();
          card?.scrollIntoView({ block: "start" });
        }),
    );
  }
  document.querySelectorAll<HTMLAnchorElement>("[data-open-start]").forEach(link => {
    link.onclick = event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      const id = startIdFromHash(link.hash);
      if (!id) return;
      const url = new URL(pageUrl(window.location.href, "사업 설계 · start.md"));
      url.hash = `start-${id}`;
      if (url.href !== window.location.href) history.pushState(null, "", url.href);
      const detail = document.getElementById(`start-${id}`);
      if (!(detail instanceof HTMLDetailsElement)) return;
      detail.open = true;
      detail.querySelector("summary")?.focus();
      detail.scrollIntoView({ block: "start" });
    };
  });
  document.querySelectorAll<HTMLButtonElement>("[data-copy-start]").forEach(button => {
    button.onclick = async () => {
      const id = button.dataset.copyStart;
      const field = Array.from(document.querySelectorAll<HTMLTextAreaElement>("[data-start-source]")).find(el => el.dataset.startSource === id);
      const status = Array.from(document.querySelectorAll<HTMLElement>("[data-start-notice]")).find(el => el.dataset.startNotice === id);
      if (!field || !status) return;
      try { await navigator.clipboard.writeText(field.value); status.textContent = "start.md 사본을 복사했습니다. 원본 변경·공유 저장은 아닙니다."; }
      catch { field.focus(); field.select(); status.textContent = "자동 복사가 제한되었습니다. 선택된 원문을 직접 복사해 주세요."; }
    };
  });
  document.querySelectorAll<HTMLButtonElement>("[data-copy-brief]").forEach(
    (button) =>
      (button.onclick = async () => {
        const id = button.dataset.copyBrief;
        const field = Array.from(
          document.querySelectorAll<HTMLTextAreaElement>("[data-task-brief]"),
        ).find((el) => el.dataset.taskBrief === id);
        const status = Array.from(
          document.querySelectorAll<HTMLElement>("[data-brief-notice]"),
        ).find((el) => el.dataset.briefNotice === id);
        if (!field || !status) return;
        try {
          await navigator.clipboard.writeText(field.value);
          status.textContent =
            "작업 지시문을 복사했습니다. 개인정보가 없는지 확인한 뒤 본인의 AI 대화에 직접 붙여 넣으세요.";
        } catch {
          field.focus();
          field.select();
          status.textContent =
            "자동 복사가 제한되었습니다. 선택된 지시문을 키보드로 복사해 주세요.";
        }
      }),
  );
  document.querySelectorAll<HTMLButtonElement>("[data-discard-task]").forEach(
    (button) =>
      (button.onclick = () => {
        if (saving) return;
        const id = button.dataset.discardTask!;
        taskDrafts.remove(id);
        openTaskId = id;
        notice =
          "미저장 편집을 지우고 마지막으로 조회한 값으로 되돌렸습니다. 공용 자료는 바꾸지 않았습니다.";
        render();
        const field = Array.from(
          document.querySelectorAll<HTMLFormElement>("[data-task]"),
        )
          .find((form) => form.dataset.task === id)
          ?.querySelector<HTMLInputElement>("[name=title]");
        field?.focus();
      }),
  );
  const filterForm = document.querySelector<HTMLFormElement>("#task-filters");
  if (filterForm) {
    filterForm.onsubmit = (e) => e.preventDefault();
    const updateFilters = () => {
      taskFilters = {
        query: document.querySelector<HTMLInputElement>("#task-query")!.value,
        owner:
          document.querySelector<HTMLSelectElement>("#owner-filter")!.value,
        phase:
          document.querySelector<HTMLSelectElement>("#phase-filter")!.value,
        status:
          document.querySelector<HTMLSelectElement>("#status-filter")!.value,
        blockedOnly:
          document.querySelector<HTMLInputElement>("#blocked-filter")!.checked,
        unfinishedOnly: document.querySelector<HTMLInputElement>(
          "#unfinished-task-filter",
        )!.checked,
        layout:
          document.querySelector<HTMLSelectElement>("#board-layout")!.value ===
          "list"
            ? "list"
            : "board",
      };
      const filtered = filterTasks(state.tasks, taskFilters),
        visible = new Set(filtered.map((t) => t.id));
      document
        .querySelectorAll<HTMLElement>("[data-task-card]")
        .forEach(
          (card) => (card.hidden = !visible.has(card.dataset.taskCard!)),
        );
      document
        .querySelectorAll<HTMLElement>("[data-task-status]")
        .forEach((section) => {
          section.hidden =
            (!!taskFilters.status &&
              section.dataset.taskStatus !== taskFilters.status) ||
            (taskFilters.layout === "list" &&
              !filtered.some((t) => t.status === section.dataset.taskStatus));
          section.querySelector("[data-board-count]")!.textContent = String(
            filtered.filter((t) => t.status === section.dataset.taskStatus)
              .length,
          );
        });
      document
        .querySelector(".board")!
        .classList.toggle("task-list", taskFilters.layout === "list");
      document.querySelector("#task-results")!.textContent =
        `${filtered.length}개 표시 / 전체 ${state.tasks.length}개 작업`;
      document.querySelector<HTMLElement>("#task-no-results")!.hidden =
        filtered.length > 0;
    };
    filterForm.oninput = updateFilters;
    filterForm.onchange = updateFilters;
    document.querySelector<HTMLButtonElement>("#reset-task-filters")!.onclick =
      () => {
        taskFilters = emptyTaskFilters();
        render();
        document.querySelector<HTMLInputElement>("#task-query")?.focus();
      };
  }
  document
    .querySelectorAll<HTMLButtonElement>("[data-open-task]")
    .forEach((button) => {
      button.onclick = () => {
        openTaskId = button.dataset.openTask || "";
        navigateWorkspace("로드맵");
        const room = Array.from(
          document.querySelectorAll<HTMLDetailsElement>("[data-task-room]"),
        ).find((item) => item.dataset.taskRoom === openTaskId);
        room?.querySelector<HTMLElement>("summary")?.focus();
        room?.scrollIntoView({ block: "start", behavior: "auto" });
      };
    });
  document.querySelectorAll<HTMLElement>("[data-target]").forEach(
    (b) =>
      (b.onclick = () => {
        selected = b.dataset.target!;
        render();
        document.querySelector<HTMLTextAreaElement>("textarea")!.focus();
      }),
  );
  const cancel = document.querySelector<HTMLButtonElement>("#cancel");
  if (cancel)
    cancel.onclick = () => {
      const previous = selected;
      selected = "";
      render();
      document.getElementById(previous)?.focus();
    };
  const form = document.querySelector<HTMLFormElement>("#feedback-form");
  if (form) {
    const draft = opinionDrafts.opinion(previewVersion, selected);
    const description =
      form.querySelector<HTMLTextAreaElement>("[name=description]")!;
    const kind = form.querySelector<HTMLSelectElement>("[name=kind]")!;
    if (draft) {
      description.value = draft.description;
      kind.value = draft.kind;
    }
    const remember = () =>
      opinionDrafts.rememberOpinion(previewVersion, selected, {
        description: description.value,
        kind: kind.value,
      });
    form.oninput = remember;
    form.onchange = remember;
    document.querySelector<HTMLButtonElement>("#discard-opinion")!.onclick =
      () => {
        opinionDrafts.removeOpinion(previewVersion, selected);
        render();
        document
          .querySelector<HTMLTextAreaElement>("[name=description]")
          ?.focus();
      };
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (busy) return;
      busy = true;
      const submit = form.querySelector<HTMLButtonElement>("[type=submit]")!;
      submit.disabled = true;
      try {
        const data = new FormData(form);
        const next = addFeedback(state, {
          page: "lesson",
          version: previewVersion,
          target: selected,
          description: String(data.get("description")),
          kind: String(data.get("kind")),
          author: identity,
        });
        const item = next.feedback[0];
        const key = JSON.stringify([
          identity,
          item.version,
          item.target,
          item.kind,
          item.description,
        ]);
        item.id = requestId(key);
        if (await save({ type: "feedback", item }, key)) {
          opinionDrafts.removeOpinion(item.version, item.target);
          feedbackFilters = emptyFeedbackFilters();
          navigateWorkspace("제안·검수");
          document.querySelector<HTMLElement>("#main")!.focus();
        } else showNotice();
      } catch (error) {
        notice = (error as Error).message;
        showNotice();
      } finally {
        busy = false;
        submit.disabled = false;
      }
    };
  }
  const feedbackQuery =
    document.querySelector<HTMLInputElement>("#feedback-query");
  if (feedbackQuery) {
    const status = document.querySelector<HTMLSelectElement>(
      "#feedback-state-filter",
    )!;
    const kind = document.querySelector<HTMLSelectElement>(
      "#feedback-kind-filter",
    )!;
    const version = document.querySelector<HTMLSelectElement>(
      "#feedback-version-filter",
    )!;
    const unfinished = document.querySelector<HTMLInputElement>(
      "#feedback-unfinished",
    )!;
    const update = () => {
      feedbackFilters = {
        query: feedbackQuery.value,
        status: status.value,
        kind: kind.value,
        version: version.value,
        unfinishedOnly: unfinished.checked,
      };
      const visible = new Set(
        filterFeedback(state.feedback, feedbackFilters).map((f) => f.id),
      );
      document
        .querySelectorAll<HTMLElement>("[data-feedback-card]")
        .forEach((card) => {
          card.hidden = !visible.has(card.dataset.feedbackCard!);
        });
      document.querySelector<HTMLElement>("#feedback-count")!.textContent =
        `${visible.size} / ${state.feedback.length}개 의견`;
      document.querySelector<HTMLElement>("#feedback-empty")!.hidden =
        !!visible.size || !state.feedback.length;
    };
    feedbackQuery.oninput = update;
    [status, kind, version, unfinished].forEach((control) => {
      control.onchange = update;
    });
    document.querySelector<HTMLButtonElement>(
      "#reset-feedback-filters",
    )!.onclick = () => {
      feedbackQuery.value = status.value = kind.value = version.value = "";
      unfinished.checked = false;
      update();
      feedbackQuery.focus();
    };
  }
  document
    .querySelectorAll<HTMLButtonElement>("[data-feedback-target]")
    .forEach((button) => {
      button.onclick = () => {
        const target = button.dataset.feedbackTarget!;
        navigateWorkspace("샘플 검토", target);
        if (selected) document.getElementById(selected)?.focus();
      };
    });
  document
    .querySelectorAll<HTMLSelectElement>("[data-feedback-status]")
    .forEach(
      (s) =>
        (s.onchange = async () => {
          const f = state.feedback.find(
            (f) => f.id === s.dataset.feedbackStatus,
          )!;
          if (
            await save({
              type: "status",
              id: f.id,
              revision: f.revision ?? 1,
              status: s.value as Status,
            })
          ) {
            render();
            focusFeedbackAction(f.id, "status");
          } else {
            s.value = f.status;
            showNotice();
          }
        }),
    );
  document.querySelectorAll<HTMLElement>("[data-verify]").forEach(
    (b) =>
      (b.onclick = async () => {
        const f = state.feedback.find((f) => f.id === b.dataset.verify)!;
        const key = JSON.stringify([
          "review",
          identity,
          f.id,
          previewVersion,
          b.dataset.result,
        ]);
        if (
          await save(
            {
              type: "review",
              id: requestId(key),
              feedback: f,
              version: previewVersion,
              result: b.dataset.result!,
            },
            key,
          )
        ) {
          render();
          focusFeedbackAction(f.id, "review", b.dataset.result);
        } else showNotice();
      }),
  );
  document.querySelectorAll<HTMLElement>("[data-decision]").forEach(
    (b) =>
      (b.onclick = async () => {
        const d = state.decisions.find((d) => d.id === b.dataset.decision)!;
        if (
          await save({
            type: "decision",
            id: d.id,
            revision: d.revision ?? 1,
            resolved: !d.resolved,
          })
        ) {
          render();
          Array.from(
            document.querySelectorAll<HTMLButtonElement>("[data-decision]"),
          )
            .find((button) => button.dataset.decision === d.id)
            ?.focus();
        } else showNotice();
      }),
  );
  document.querySelectorAll<HTMLFormElement>("[data-reply]").forEach((form) => {
    const replyId = form.dataset.reply!;
    const textarea = form.querySelector<HTMLTextAreaElement>("[name=body]")!;
    textarea.value = opinionDrafts.reply(replyId);
    textarea.oninput = () =>
      opinionDrafts.rememberReply(replyId, textarea.value);
    form.onsubmit = async (e) => {
      e.preventDefault();
      const body = String(new FormData(form).get("body")).trim();
      if (!body) return;
      const key = JSON.stringify(["reply", identity, form.dataset.reply, body]);
      if (
        await save(
          {
            type: "reply",
            id: requestId(key),
            feedbackId: form.dataset.reply!,
            body,
          },
          key,
        )
      ) {
        opinionDrafts.removeReply(replyId);
        render();
        Array.from(document.querySelectorAll<HTMLFormElement>("[data-reply]"))
          .find((el) => el.dataset.reply === replyId)
          ?.querySelector<HTMLTextAreaElement>("textarea")
          ?.focus();
      } else showNotice();
    };
  });
  if (cloudMode && !writable) {
    document
      .querySelectorAll<
        | HTMLInputElement
        | HTMLSelectElement
        | HTMLTextAreaElement
        | HTMLButtonElement
      >("#feedback-form input,#feedback-form select,#feedback-form textarea,#feedback-form button,[data-reply] input,[data-reply] textarea,[data-reply] button")
      .forEach((control) => {
        control.disabled = true;
      });
  }
  if (cloudMode) {
    const role = cloud?.role;
    document
      .querySelectorAll<HTMLButtonElement>("[data-task] button")
      .forEach(
        (b) =>
          (b.disabled =
            !writable || !["coordinator", "developer"].includes(role ?? "")),
      );
    document
      .querySelectorAll<HTMLSelectElement>("[data-feedback-status]")
      .forEach(
        (b) =>
          (b.disabled =
            !writable || !["coordinator", "developer"].includes(role ?? "")),
      );
    document
      .querySelectorAll<HTMLButtonElement>("[data-decision]")
      .forEach((b) => (b.disabled = !writable || role !== "coordinator"));
  }
}
async function logoutCurrentSession() {
  if (!cloud || authBusy || (!authUserId && !cloud.userId && !logoutFailed)) return;
  if (!logoutFailed && !isAccountEntryPage(tab) && (saving || hasUnfinishedPortalWork("logout")) &&
      !window.confirm("저장하지 않은 내용이 사라질 수 있습니다. 로그아웃할까요?")) return;
  const actor = authUserId;
  closingSession = authBusy = true;
  markLogoutInterrupted(true);
  focusCheckActor = "";
  cloud.invalidate();
  clearPrivateView();
  notice = "로그아웃 중입니다.";
  render();
  try {
    const { error } = await cloud.client.auth.signOut({ scope: "local" });
    logoutFailed = Boolean(error);
    if (!logoutFailed && (!authUserId || authUserId === actor)) {
      authUserId = "";
      authEmail = readRememberedEmail(emailStorage);
      rememberEmail = !!authEmail;
      signupDraft = undefined;
      tab = "내 계정";
      history.replaceState(history.state, "", pageUrl(window.location.href, tab));
      notice = "";
    }
  } catch {
    logoutFailed = true;
  } finally {
    closingSession = authBusy = false;
    const changedActor = !!authUserId && !!actor && authUserId !== actor;
    if (changedActor) logoutFailed = false;
    markLogoutInterrupted(logoutFailed);
    if (changedActor) { void reload(); return; }
    render();
    app.querySelector<HTMLElement>(logoutFailed ? "#portal-logout" : "#login-form [name=email]")?.focus();
  }
}

app.addEventListener("click", event => {
  if (!(event.target instanceof Element)) return;
  const logout = event.target.closest<HTMLButtonElement>("#portal-logout, #logout");
  if (logout && app.contains(logout) && !logout.disabled) void logoutCurrentSession();
});

let recoveringPassword = false;
if (cloud) {
  cloud.client.auth.onAuthStateChange((event, session) => {
    if (event === "PASSWORD_RECOVERY") recoveringPassword = true;
    const next = session?.user.id ?? "";
    // A failed signOut can clear the SDK's local session. INITIAL_SESSION
    // with no user is not a new logout result. Keep the explicit retry usable.
    if (!closingSession && logoutFailed && (event === "SIGNED_OUT"
        || (!authInitializing && event === "SIGNED_IN" && next && authUserId !== next))) {
      logoutFailed = false;
      markLogoutInterrupted(false);
    }
    if (next === authUserId && event !== "SIGNED_OUT") return;
    const previousUserId = authUserId;
    if (previousUserId && previousUserId !== next) {
      documents.disconnect(true);
      authEmail = readRememberedEmail(emailStorage);
      rememberEmail = !!authEmail;
      signupDraft = undefined;
    }
    authUserId = next;
    if (next) resendOnly = false;
    cloud!.invalidate();
    clearPrivateView(!previousUserId && !!next);
    notice = next
      ? checkingMembershipNotice
      : "세션이 종료되었습니다. 다시 로그인해 주세요.";
    render();
    // Never await SDK calls inside the auth callback (SDK lock).
    if (next && !authBusy && !authInitializing && !sessionShielded())
      setTimeout(() => {
        void reload();
      }, 0);
  });
}
const initialBusinessPage = tab !== "안내" && !isAccountEntryPage(tab);
let callbackFailed = callback.hadError;
let callbackErrorCode: string | undefined;
if (cloud) {
  try {
    const result = await cloud.client.auth.initialize();
    callbackErrorCode = result.error?.code;
    callbackFailed ||=
      Boolean(result.error) ||
      (callback.hadCode &&
        new URL(window.location.href).searchParams.has("code"));
  } catch {
    callbackFailed = true;
  }
}
if (callback.present || initialWorkspaceHref !== callback.cleanHref)
  history.replaceState(history.state, "", initialWorkspaceHref);
if (cloud && !recoveringPassword && !sessionShielded()) {
  confirmationScreen ??= confirmationProblem(callback, callbackFailed, callbackErrorCode);
  if (confirmationScreen) {
    // The existing browser session may belong to someone else. Show a choice before reading any account.
    const saved = await cloud.client.auth.getSession().catch(() => null);
    if (saved?.data.session) authUserId = saved.data.session.user.id;
    if (!new URL(callback.cleanHref).searchParams.has("view"))
      history.replaceState(history.state, "", pageUrl(window.location.href, "내 계정"));
  }
}
await reload();
authInitializing = false;
if (callback.present && callbackFailed && callback.otherFlow)
  notice = "이 링크로 요청을 마치지 못했습니다. 해당 절차에서 받은 가장 최근 메일을 확인해 주세요.";
render();
const restrictedOnEntry = restrictedStage();
if (cloud?.applicationState === "unverified") showAuthGuidance("verify-required", "#login-form [name=email]");
else if (restrictedOnEntry && (initialBusinessPage || !callbackFailed && !callback.otherFlow && !recoveringPassword &&
  (callback.signup || callback.hadCode && !!cloud?.signupProfile))) showAuthGuidance(restrictedOnEntry);
