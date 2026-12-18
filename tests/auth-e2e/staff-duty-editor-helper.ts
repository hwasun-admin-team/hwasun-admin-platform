import type { Locator, Page } from "@playwright/test";

type Root = Locator | Page;
export const editorSection = {
  classification: "분류·주관 팀·색상", stages: "진행 단계·세부 할 일", schedule: "일정·반복",
  people: "담당·협조·공유", parent: "세부 할 일·상위 업무", notes: "메모·첨부", budget: "지출·예산",
} as const;
export function enterSetting(root: Root, key: keyof typeof editorSection) {
  return root.getByRole("button",{name:editorSection[key],exact:true}).click();
}
export function applySetting(root: Root) {
  return root.locator(".duty-editor-section-actions").getByRole("button",{name:"적용",exact:true}).click();
}
