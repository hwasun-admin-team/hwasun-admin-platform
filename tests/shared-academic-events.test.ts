import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  eventMonth, readSharedEvents, sharedEventsForPeriod, upcomingPeriod,
} from "../src/shared-academic-events";
import { administrationDashboard } from "../src/administration-home";

const access = { projectId: "here", userId: "staff", revision: 4 };
const event = { source: "academic", kind: "event", title: "공동 행사",
  start: "2026-12-15", end: "2026-12-16", id: "a0000000-0000-4000-8000-000000000001", revision: 1 };
const result = { projectId: "here", actorId: "staff", canManage: false, events: [event] };
const range = upcomingPeriod("2026-12-16");

describe("shared academic events", () => {
  it("includes a current event and the entire following month across a year boundary", () => {
    expect(range).toEqual({ from: "2026-12-16", to: "2027-01-31" });
    expect(eventMonth("2028-03-01", -1)).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    const events = [event, { ...event, title: "제외", end: "2026-12-15", id: event.id.slice(0, -1) + "2" },
      { ...event, title: "다음 달", id: event.id.slice(0, -1) + "3", start: "2027-01-31", end: "2027-02-03" },
      { ...event, title: "다다음 달", id: event.id.slice(0, -1) + "4", start: "2027-02-01", end: "2027-02-01" }];
    expect(sharedEventsForPeriod({ ...result, events: events.reverse() }, access, range).map(e => e.title))
      .toEqual(["공동 행사", "다음 달"]);
  });
  it("drops browser drafts, other categories, leave and unneeded properties before display or counting", () => {
    const events = [{ ...event, privateMemo: "보관 금지" }, { ...event, source: "draft" },
      { ...event, source: "service", get title() { throw Error("복무 제목을 읽지 않아야 합니다."); } },
      { ...event, kind: "leave" }, { ...event, kind: "holiday", title: "행사 휴일" }, { ...event, kind: "other" }];
    expect(sharedEventsForPeriod({ ...result, events }, access, range)).toEqual([{
      id: event.id, title: "공동 행사", start: event.start, end: event.end, revision: 1,
    }]);
  });
  it("keeps the newest revision without counting stale duplicates and fails closed on conflict", () => {
    const newer = { ...event, revision: 2, title: "새 제목" };
    expect(sharedEventsForPeriod({ ...result, events: [newer, event, newer] }, access, range)
      .map(e => e.title)).toEqual(["새 제목"]);
    for (const invalid of [{ projectId: "else" }, { actorId: "changed" }, { events: [event, { ...event, title: "충돌" }] },
      { events: [{ ...event, start: "2026-02-29" }] }, { events: [{ ...event, title: "" }] },
      { events: [{ ...event, id: "draft:1" }] }, { events: [{ ...event, revision: 0 }] }]) {
      expect(() => sharedEventsForPeriod({ ...result, ...invalid }, access, range)).toThrow();
    }
  });
  it("does not mount the staff feed on previews, limited grants or instructor dashboards", () => {
    const context = { connected: true, authenticated: true, preview: false, sharedEvents: "home" as const };
    expect(administrationDashboard("staff", { ...context, limitedDataView: true })).not.toContain("data-shared-agenda");
    expect(administrationDashboard("instructor", context)).not.toContain("data-shared-agenda");
    expect(administrationDashboard("director", { ...context, preview: true, sharedEvents: undefined }))
      .not.toContain("data-shared-agenda");
  });
  it("requires the same authenticated actor before and after reading, and discards superseded responses", async () => {
    const user = (id: string) => ({ data: { user: { id } }, error: null });
    const getUser = vi.fn().mockResolvedValueOnce(user("other")).mockResolvedValueOnce(user("staff"))
      .mockResolvedValueOnce(user("other")).mockResolvedValue(user("staff"));
    const rpc = vi.fn(() => ({ abortSignal: () => Promise.resolve({ data: result, error: null }) }));
    const client = { auth: { getUser }, rpc } as unknown as SupabaseClient;
    const controller = new AbortController();
    const read = (active = () => true) => readSharedEvents(client, access, range, active, controller.signal);
    await expect(read()).rejects.toThrow();
    expect(rpc).not.toHaveBeenCalled();
    await expect(read()).rejects.toThrow();
    await expect(read()).resolves.toHaveLength(1);
    let checks = 0;
    await expect(read(() => ++checks === 1)).rejects.toThrow();
    controller.abort();
    await expect(read()).rejects.toThrow();
    expect(rpc).toHaveBeenCalledTimes(3);
  });
});
