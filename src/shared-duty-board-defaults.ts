import type { SharedDutyTemplate } from "./shared-staff-duty";
import type { SharedDuty, SharedDutyBoardSource } from "./shared-staff-duty-api";
import type { StaffDutyDefaultOverride } from "./staff-duty-defaults-api";

type BoardDomain = { id: string; title: string };
type BoardIdentity = Pick<SharedDutyBoardSource, "taskId" | "itemId">;

export type RailBoardTemplate = SharedDutyTemplate & {
  source: BoardIdentity;
  parentTitle?: string;
  domainLabel?: string;
  originalTitle: string;
  originalSection: string;
  originalWorkType: SharedDutyTemplate["structure"]["workType"];
};

export function boardQuickId({ taskId, itemId }: BoardIdentity) {
  return itemId === null ? "board:" + taskId : "board-child:" + JSON.stringify([taskId, itemId]);
}

function defaultSection(value: StaffDutyDefaultOverride | undefined, domains: readonly BoardDomain[]) {
  if (!value) return undefined;
  if (value.domainLabel) return value.domainLabel;
  if (value.domainId === null) return "미지정";
  return domains.find(domain => domain.id === value.domainId)?.title;
}

export function railBoardTemplates(templates: readonly SharedDutyTemplate[],
  overrides: readonly StaffDutyDefaultOverride[] = [], domains: readonly BoardDomain[] = []): RailBoardTemplate[] {
  const own = new Map(overrides.filter(value => value.own).map(value => [boardQuickId(value), value]));
  return templates.flatMap(template => {
    const source = { taskId: template.id, itemId: null };
    const parent = own.get(boardQuickId(source));
    const section = defaultSection(parent, domains) ?? template.structure.section;
    const title = parent?.title ?? template.title;
    const children: RailBoardTemplate[] = [];
    const checklist = template.structure.checklist.map((item, index) => {
      const identity = template.checklistSource?.[index];
      if (!identity) return item;
      const childSource = { taskId: source.taskId, itemId: identity.id };
      const child = own.get(boardQuickId(childSource));
      const childSection = defaultSection(child, domains);
      const itemTitle = child?.title ?? item.title;
      const workType = child?.workType === undefined ? item.workType : child.workType;
      children.push({
        id: boardQuickId(childSource), source: childSource, parentTitle: title,
        title: itemTitle, originalTitle: item.title, originalSection: template.structure.section, originalWorkType: item.workType,
        roleId: template.roleId, roleTitle: template.roleTitle, assigned: template.assigned,
        domainKey: child?.domainId === undefined ? template.domainKey : child.domainId ?? undefined,
        domainLabel: child?.domainLabel, recurring: child?.recurring ?? identity.recurring,
        structure: { section: childSection ?? section, workType, checklist: [] },
      });
      return { ...item, title: itemTitle, workType, ...(childSection ? { section: childSection } : {}) };
    });
    return [{
      ...template, source, title, originalTitle: template.title, originalSection: template.structure.section,
      originalWorkType: template.structure.workType,
      domainKey: parent?.domainId === undefined ? template.domainKey : parent.domainId ?? undefined,
      domainLabel: parent?.domainLabel, recurring: parent?.recurring ?? template.recurring,
      structure: { ...template.structure, section, workType: parent?.workType === undefined ? template.structure.workType : parent.workType, checklist },
    }, ...children];
  });
}

export function linkedDutyDefaults(tasks: readonly SharedDuty[], overrides: readonly StaffDutyDefaultOverride[] = [],
  domains: readonly BoardDomain[] = []): SharedDuty[] {
  if (!overrides.length) return [...tasks];
  const lookup = new Map(overrides.map(value => [JSON.stringify([value.actorId, boardQuickId(value)]), value]));
  return tasks.map(task => {
    const source = task.boardSource;
    if (!source || source.retrospective || task.completedAt || !task.structure) return task;
    const find = (itemId: string | null) => lookup.get(JSON.stringify([task.assigneeId, boardQuickId({ taskId: source.taskId, itemId })]));
    const parent = find(source.itemId);
    if (!parent && !source.childItemIds?.some(itemId => itemId && find(itemId))) return task;
    const completedItems = new Set(task.completedSubtasks?.map(item => item.index));
    const checklist = task.structure.checklist.map((child, index) => {
      const itemId = source.childItemIds?.[index];
      const value = itemId && !completedItems.has(index) ? find(itemId) : undefined;
      if (!value) return child;
      const section = defaultSection(value, domains);
      return { ...child, title: value.title ?? child.title,
        workType: value.workType === undefined ? child.workType : value.workType,
        ...(section ? { section } : {}) };
    });
    return { ...task, title: parent?.title ?? task.title,
      structure: { section: defaultSection(parent, domains) ?? task.structure.section,
        workType: parent?.workType === undefined ? task.structure.workType : parent.workType, checklist } };
  });
}
