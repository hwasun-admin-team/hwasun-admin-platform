import { expect, test, vi } from "vitest";
import { localChoiceAdvice, localChoicePrompt, openReadySession, type LocalChoiceItem } from "../src/today-local-choice";

test.each(["downloadable", "downloading", "unavailable", "unknown"])("설치 또는 접근이 필요한 모델은 열지 않음 · %s", async state => {
  const create = vi.fn();
  const api = { availability: async () => state, create };
  expect(await openReadySession(api, new AbortController().signal)).toBeUndefined();
  expect(create).not.toHaveBeenCalled();
});

test("검토 취소 후 지원 여부가 확인되어도 모델을 열지 않는다", async () => {
  const controller = new AbortController();
  const api = { availability: async () => "available", create: vi.fn() };
  const pending = openReadySession(api, controller.signal);
  controller.abort();
  expect(await pending).toBeUndefined();
  expect(api.create).not.toHaveBeenCalled();
});

test("이미 사용 가능한 기기 모델에만 동일한 입출력 설정 적용", async () => {
  const options = {expectedInputs: [{type:"text", languages:["en"]}], expectedOutputs: [{type:"text", languages:["en"]}]};
  const signal = new AbortController().signal;
  const api = { availability: vi.fn(async () => "available"), create: vi.fn() };
  await openReadySession(api, signal);
  expect(api.availability).toHaveBeenCalledWith(options);
  expect(api.create).toHaveBeenCalledWith({ ...options, signal });
});

const ordinary = {
  id: "sensitive-key", title: "내부 제목", late: true, dueToday: false, review: false, reminder: false, unlocks: 1,
};
const review = { ...ordinary, id: "another-key", title: "확인할 일", late: false, review: true, unlocks: 0 };
const items = [ordinary, review];

test("기기 모델 입력에 이름, ID, 추가 필드와 잘못된 값이 포함되지 않는다", () => {
  const malformed = { ...review, extra: "secret", dueToday: "secret", unlocks: "secret" } as unknown as LocalChoiceItem;
  const prompt = localChoicePrompt([ordinary, malformed]);
  expect(prompt).not.toMatch(/secret|sensitive-key|another-key|[가-힣]/);
  expect(JSON.parse(prompt.split("\n").at(-1)!)).toEqual([
    {key: "A", reminder: false, overdue: true, today: false, review: false, unlocks: 1},
    {key: "B", reminder: false, overdue: false, today: false, review: true, unlocks: 0},
  ]);
});

test("추천에는 원래 제목과 검증한 이유만 표시한다", () => {
  expect(localChoiceAdvice(items, "B review\n")).toEqual({title: "확인할 일", reason: "내 확인이 필요해요."});
  expect(localChoiceAdvice(items, "A unlocks")?.reason).toContain("1건");
});

test.each(["B overdue", "B first", "C first", "A review", "B unlocks", "A overdue\nB review",
  "A anything", "B", "A today", "A reminder", "B review 부가 문장", "<b>A first</b>"])(
  "허용되지 않은 답이나 사실과 다른 근거를 거부 · %s",
  answer => expect(localChoiceAdvice(items, answer)).toBeUndefined(),
);

test("재요청 우선 기준을 기기 모델이 변경하지 않는다", () => {
  const pending = [{ ...ordinary, reminder: true }, review];
  expect(localChoicePrompt(pending)).not.toContain('"B"');
  expect(localChoiceAdvice(pending, "B review")).toBeUndefined();
  expect(localChoiceAdvice(pending, "A reminder")?.title).toBe(ordinary.title);
});
