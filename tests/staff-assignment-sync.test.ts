import { afterEach, expect, test, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { signalStaffAssignments, watchStaffAssignments } from "../src/staff-assignment-sync";
import { watchStaffResults } from "../src/staff-result-notifications";
import { mergeCalendarChange } from "../src/shared-duty-calendar-changes";

const scope = { projectId: "sample", userId: "staff" };
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function fixture() {
  vi.useFakeTimers();
  const doc = Object.assign(new EventTarget(), { hidden: false });
  const pin = Object.assign(new EventTarget(), {
    document: Object.assign(new EventTarget(), { hidden: false }), closed: false,
  });
  const pip = Object.assign(new EventTarget(), { window: null as typeof pin | null });
  const channels = new Set<Channel>();
  const sent: unknown[] = [];
  class Channel {
    constructor(readonly name: string) { channels.add(this); }
    onmessage?: (event: { data: unknown }) => void;
    postMessage(data: unknown) {
      sent.push(data);
      for (const other of channels) if (other !== this && other.name === this.name) other.onmessage?.({ data });
    }
    close() { channels.delete(this); }
  }
  const host = Object.assign(new EventTarget(), { setTimeout, clearTimeout, BroadcastChannel: Channel, documentPictureInPicture: pip });
  vi.stubGlobal("window", host);
  vi.stubGlobal("document", doc);
  const today = vi.fn(), calendar = vi.fn(), bell = vi.fn();
  let approved = true;
  const active = () => approved;
  const stopToday = watchStaffAssignments(scope, active, today);
  const stopCalendar = watchStaffAssignments(scope, active, calendar, { includeStorage: false });
  let received: (change: unknown) => void;
  let status: (state: string) => void;
  const channel = {
    on(event: string, filter: unknown, listener: typeof received) {
      expect(event).toBe("postgres_changes");
      expect(filter).toMatchObject({ table: "portal_staff_result_revisions", filter: "actor_id=eq.staff" });
      received = listener;
      return channel;
    },
    subscribe(listener: typeof status) { status = listener; return channel; },
  };
  const client = { channel: vi.fn(() => channel), removeChannel: vi.fn(async () => {}) };
  const online = vi.fn();
  const stopBell = watchStaffResults(client as unknown as SupabaseClient, scope, active, bell, online);
  return {
    today, calendar, bell, online, doc, host, pin, pip, sent, channels, Channel, client,
    tick: (ms = 350) => vi.advanceTimersByTime(ms),
    authorize: (ok: boolean) => { approved = ok; },
    connection: (state: string) => status(state),
    change: (revision: number, actor = scope.userId, project = scope.projectId) =>
      received({ new: { actor_id: actor, project_id: project, revision, title: "비공개 업무" } }),
    stop: () => { stopToday(); stopCalendar(); stopBell(); },
  };
}

test("저장 알림은 같은 계정의 창에서 즉시 한 번만 처리하고 대기 중인 범위는 합친다", () => {
  const f = fixture();
  const saved = vi.fn(() => true), full = vi.fn();
  const stop = watchStaffAssignments(scope, () => true, full, {includeStorage: false, saved});
  const signal = (actor: string) => f.host.dispatchEvent(Object.assign(new Event("storage"),
    {key: "hwasun:calendar-changed:sample:" + actor, newValue: "duty:123"}));
  f.doc.hidden = true;
  signal("other");
  signal("staff");
  expect(saved).toHaveBeenCalledExactlyOnceWith("duty:123");
  f.doc.hidden = false;
  f.host.dispatchEvent(new Event("focus"));
  f.tick();
  expect(full).not.toHaveBeenCalled();
  stop();
  signal("staff");
  expect(saved).toHaveBeenCalledTimes(1);
  f.stop();
  expect(mergeCalendarChange(undefined, "duty")).toBe("duty");
  expect(mergeCalendarChange("duty", "plan")).toBe("plan");
  expect(mergeCalendarChange("plan", "duty")).toBe("plan");
  expect(mergeCalendarChange("plan", "all")).toBe("all");
  expect(mergeCalendarChange("all", "duty")).toBe("all");
});

test("한 구독으로 계정과 기관에 맞는 변경만 받고 연속 이벤트와 창 간 중복을 합친다", () => {
  const f = fixture();
  f.connection("SUBSCRIBED");
  expect(f.online).toHaveBeenLastCalledWith(true);
  f.change(1, "someone");
  f.change(2, "staff", "different");
  f.tick();
  expect(f.client.channel).toHaveBeenCalledTimes(1);
  expect(f.bell).toHaveBeenCalledTimes(1);
  expect(f.today).not.toHaveBeenCalled();
  f.change(3);
  f.change(4);
  f.tick();
  expect(f.today).toHaveBeenCalledTimes(1);
  expect(f.calendar).toHaveBeenCalledTimes(1);
  expect(f.sent).toEqual(["4"]);
  const sibling = new f.Channel([...f.channels][0].name);
  sibling.postMessage("4");
  sibling.postMessage("3");
  sibling.postMessage({ title: "무시" });
  signalStaffAssignments({ ...scope, userId: "someone" }, "revision", "5");
  f.tick();
  expect(f.today).toHaveBeenCalledTimes(1);
  sibling.postMessage("5");
  f.tick();
  expect(f.today).toHaveBeenCalledTimes(2);
  expect(f.calendar).toHaveBeenCalledTimes(2);
  expect(f.sent.at(-1)).toBe("5");
  sibling.close();
  f.stop();
  expect(f.channels.size).toBe(0);
});

test("원래 창을 숨겨도 고정 창은 즉시 갱신하고 일반 달력은 다시 표시될 때 한 번만 갱신한다", () => {
  const f = fixture();
  f.doc.hidden = true;
  f.pip.window = f.pin;
  f.pip.dispatchEvent(new Event("enter"));
  f.change(7);
  f.tick();
  expect(f.today).toHaveBeenCalledTimes(1);
  expect(f.bell).not.toHaveBeenCalled();
  expect(f.calendar).not.toHaveBeenCalled();
  f.tick(1800);
  f.pin.dispatchEvent(new Event("focus"));
  f.pin.document.dispatchEvent(new Event("visibilitychange"));
  f.tick();
  expect(f.today).toHaveBeenCalledTimes(2);
  f.pin.dispatchEvent(new Event("pagehide"));
  f.doc.hidden = false;
  f.doc.dispatchEvent(new Event("visibilitychange"));
  f.host.dispatchEvent(new Event("focus"));
  f.tick();
  expect(f.today).toHaveBeenCalledTimes(2);
  expect(f.calendar).toHaveBeenCalledTimes(1);
  f.stop();
});

test("복귀와 저장 신호를 합치고 재연결 때 보완하며 권한 회수나 종료 이후에는 예약된 조회를 취소한다", () => {
  const f = fixture();
  const stored = (actor: string) => f.host.dispatchEvent(Object.assign(new Event("storage"),
    { key: "hwasun:calendar-changed:sample:" + actor, newValue: "signal" }));
  stored("different");
  f.tick();
  expect(f.today).not.toHaveBeenCalled();
  stored("staff");
  f.host.dispatchEvent(new Event("online"));
  f.host.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
  f.tick();
  expect(f.today).toHaveBeenCalledTimes(1);
  expect(f.calendar).not.toHaveBeenCalled();
  f.connection("CHANNEL_ERROR");
  f.connection("SUBSCRIBED");
  f.tick();
  expect(f.today).toHaveBeenCalledTimes(2);
  expect(f.calendar).toHaveBeenCalledTimes(1);
  f.change(6);
  f.tick(100);
  f.authorize(false);
  f.tick();
  f.change(7);
  f.tick();
  f.authorize(true);
  stored("staff");
  f.change(8);
  f.stop();
  f.tick();
  expect(f.client.removeChannel).toHaveBeenCalledTimes(1);
  expect(f.today).toHaveBeenCalledTimes(2);
  expect(f.calendar).toHaveBeenCalledTimes(1);
});
