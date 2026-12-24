import { expect, test, vi } from "vitest";
import { createStaffWorkflowApi } from "../src/staff-workflow-api";
import { invalidateCalendarReads, sharedCalendarRead } from "../src/staff-calendar-reads";

const scope = { projectId: "a", userId: "one" };
const active = () => true;
test("같은 조회를 합치고 사용자·기관·범위·연결을 섞지 않는다", async () => {
  const client = {};
  const read = vi.fn(async () => 1);
  await Promise.all([
    ...Array.from({length: 12}, () => sharedCalendarRead(client, scope, "my-plans", active, read)),
    sharedCalendarRead(client, scope, "calendar-plans", active, read),
    sharedCalendarRead(client, {...scope, userId:"two"}, "my-plans", active, read),
    sharedCalendarRead(client, {...scope, projectId:"b"}, "my-plans", active, read),
    sharedCalendarRead({}, scope, "my-plans", active, read),
  ]);
  expect(read).toHaveBeenCalledTimes(5);
  await sharedCalendarRead(client, scope, "my-plans", active, read);
  expect(read).toHaveBeenCalledTimes(6);
});

test("저장 이전의 느린 응답·실패·권한 회수 이후에는 이전 요청을 재사용하지 않는다", async () => {
  const client = {};
  let ok = true;
  let done!: (num: number) => void;
  const first = sharedCalendarRead(client, scope, "reminders", () => ok,
    () => new Promise<number>(resolve => { done = resolve; }));
  invalidateCalendarReads();
  await expect(sharedCalendarRead(client, scope, "reminders", active, async () => 2)).resolves.toBe(2);
  ok = false;
  done(1);
  await expect(first).rejects.toThrow();
  const failure = () => sharedCalendarRead(client, scope, "reminders", active, async () => { throw Error("offline"); });
  await expect(Promise.all([failure(), failure()])).rejects.toThrow("offline");
  await expect(sharedCalendarRead(client, scope, "reminders", active, async () => 3)).resolves.toBe(3);
});

test("완료 판정은 최소 필드로 읽고 이전 서버의 함수 누락에만 기존 지도를 조회한다", async () => {
  const id = "00000000-0000-4000-8000-112233445566";
  const data = {
    cases: [{ id, status: "open", workCompletedAt: null,
      stages: [{ key: "prepare", status: "done", dots: [{ key: "first", done: true }] }] }],
    links: [{ caseId: id, stepKey: "prepare", occurrenceOn: null, completedAt: null }],
  };
  const rpc = vi.fn().mockResolvedValueOnce({ data })
    .mockResolvedValueOnce({ error: { code: "PGRST202" } })
    .mockResolvedValueOnce({ data })
    .mockResolvedValueOnce({ error: { code: "42501" } })
    .mockRejectedValueOnce(new Error("offline"));
  const api = createStaffWorkflowApi({ rpc } as unknown as Parameters<typeof createStaffWorkflowApi>[0], scope, active);
  await expect(api.map.calendarProgress()).resolves.toEqual(data);
  await expect(api.map.calendarProgress()).resolves.toEqual(data);
  await expect(api.map.calendarProgress()).rejects.toMatchObject({ code: "access" });
  await expect(api.map.calendarProgress()).rejects.toMatchObject({ code: "unavailable" });
  const minimal = "portal_staff_calendar_progress_v1";
  expect(rpc.mock.calls.map(([method]) => method)).toEqual([minimal, minimal, "portal_staff_workflow_map_v2", minimal, minimal]);
});

test("먼저 열었던 창이 닫혀도 같은 조회를 기다리던 화면은 자기 권한으로 다시 읽는다", async () => {
  let visible = true;
  const client = {};
  const first = sharedCalendarRead(client, scope, "help-inbox", () => visible, async () => "old");
  const second = sharedCalendarRead(client, scope, "help-inbox", active, async () => "new");
  visible = false;
  await expect(first).rejects.toThrow();
  await expect(second).resolves.toBe("new");
});
