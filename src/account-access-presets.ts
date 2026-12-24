import { AccessValidationError, emptyAccessPermissions, parseAccessPermissions } from "./account-access-model";
import { accessCategories, type AccessActions, type AccessCategory, type AccessPermissions, type AccountKind } from "./account-access-types";

export type AccessPresetId = "education" | "admin" | "instructor";
export type AccessPresetInventory = "legacy" | "receive" | "team-default" | "none";
export type AccessPermissionPreset = Readonly<{
  id: AccessPresetId;
  label: string;
  kind: AccountKind;
  summary: string;
  scopeNote: string;
  receiving?: Readonly<{ summary: string; scopeNote: string }>;
}>;
export type AccessPermissionChange = {
  category: AccessCategory;
  action: keyof AccessActions;
  before: boolean;
  after: boolean;
} | { category: "inventory"; action: "receive"; before: boolean | undefined; after: boolean | undefined };

/** Templates describe a draft, never an account, a department assignment or a grant. */
export const accessPermissionPresets: readonly AccessPermissionPreset[] = Object.freeze([
  Object.freeze({
    id: "education" as const,
    label: "교육팀",
    kind: "staff" as const,
    summary: "교육과정·교육생·수강배정 작성",
    scopeNote: "강사·교육자료는 열람합니다. 명부 삭제와 물품관리 권한은 필요한 경우 별도로 선택하세요.",
    receiving: Object.freeze({
      summary: "교육과정·교육생·수강배정 작성과 물품 등록·입고 확정",
      scopeNote: "강사·교육자료는 열람합니다. 재고 권한은 증빙 검수와 입고 확정까지 적용됩니다.",
    }),
  }),
  Object.freeze({
    id: "admin" as const,
    label: "행정팀",
    kind: "staff" as const,
    summary: "물품관리 작성과 강사·교육자료 열람",
    scopeNote: "교육생 전체 명부·수강배정·명부 삭제 권한은 포함하지 않습니다. 예산·회계나 결재 권한과는 별개입니다.",
    receiving: Object.freeze({
      summary: "물품 등록·입고 확정과 강사·교육자료 열람",
      scopeNote: "증빙을 검수하고 입고를 확정할 수 있습니다. 예산·회계나 결재 권한과는 별개입니다.",
    }),
  }),
  Object.freeze({
    id: "instructor" as const,
    label: "강사",
    kind: "instructor" as const,
    summary: "담당 수업·명단·교육자료 열람과 교육일지 작성",
    scopeNote: "강사 명부 연결과 수업 배정 후 교육일지 메뉴가 허용된 경우에만 담당 수업 일지를 저장·제출합니다. 일반 문서 편집 권한은 부여하지 않습니다.",
  }),
]);

/** A fresh, validated permission draft; it cannot convert staff into an instructor. */
export function buildAccessPresetPermissions(id: AccessPresetId, kind: AccountKind, inventoryAccess: AccessPresetInventory = "legacy"): AccessPermissions {
  const preset = accessPermissionPresets.find(row => row.id === id);
  if (!preset || preset.kind !== kind) throw new AccessValidationError("현재 계정 종류에 맞는 권한 프리셋을 선택하세요. 강사 계정은 명부 연결 승인이 필요합니다.");
  const permissions = emptyAccessPermissions();
  if (id === "education") {
    for (const category of ["programs", "learners", "enrollments"] as const) permissions[category] = { read: true, write: true, delete: false };
    permissions.instructors.read = permissions.documents.read = true;
  } else if (id === "admin") {
    if (inventoryAccess === "legacy") permissions.inventory = { read: true, write: true, delete: false };
    permissions.instructors.read = permissions.documents.read = true;
  } else {
    permissions.programs.read = permissions.enrollments.read = permissions.documents.read = true;
  }
  if (preset.receiving && inventoryAccess === "receive") permissions.inventory.receive = true;
  return parseAccessPermissions(permissions, kind);
}

/** Custom additions or removals remain custom; a role label never hides extra rights. */
export function matchingAccessPreset(permissions: AccessPermissions, kind: AccountKind, inventoryAccess: AccessPresetInventory = "legacy"): AccessPermissionPreset | null {
  const validated = parseAccessPermissions(permissions, kind);
  return accessPermissionPresets.find(preset => preset.kind === kind && !diffAccessPermissions(validated, buildAccessPresetPermissions(preset.id, kind, inventoryAccess), kind).length) || null;
}

/** Stable changes for a before-save preview, including removed access. */
export function diffAccessPermissions(before: AccessPermissions, after: AccessPermissions, kind: AccountKind, beforeKind: AccountKind = kind): AccessPermissionChange[] {
  const previous = parseAccessPermissions(before, beforeKind), next = parseAccessPermissions(after, kind);
  const changes: AccessPermissionChange[] = [];
  for (const category of accessCategories) {
    for (const action of ["read", "write", "delete"] as const) {
      if (previous[category][action] !== next[category][action]) changes.push({ category, action, before: previous[category][action], after: next[category][action] });
    }
    if (category === "inventory" && previous.inventory.receive !== next.inventory.receive) {
      changes.push({ category, action: "receive", before: previous.inventory.receive, after: next.inventory.receive });
    }
  }
  return changes;
}
