import type { SupabaseClient } from "@supabase/supabase-js";
import { useEffect, useState } from "react";
import { LocalScheduleRepository, scheduleStorageKey } from "./academic-schedule";
import { academicScheduleSeed } from "./academic-schedule-seed";
import type { Trip } from "./hr-model";
import { SupabaseHrRepository } from "./hr-repository";
import { SupabaseLeaveRepository } from "./leave-cloud-repository";
import { allocationKind } from "./leave-model";
import type { LeaveRequest } from "./leave-types";
import { opsDate } from "./operations-model";
import type { SharedDutyScope } from "./shared-staff-duty-api";

export type CalendarOverlayAccess = { academic: boolean; leave: boolean; service: boolean };
export type CalendarOverlayEvent = {
  id: string;
  kind: "academic" | "leave" | "service";
  title: string;
  start: string;
  end: string;
};

type OverlayResult = {
  events: readonly CalendarOverlayEvent[];
  unavailable: readonly string[];
  loading: boolean;
};

const empty: OverlayResult = { events: [], unavailable: [], loading: false };

export function calendarLeaveEvents(requests: readonly Pick<LeaveRequest, "id" | "form" | "status" | "allocations" | "cancellationFrom">[]) {
  const events = new Map<string, CalendarOverlayEvent>();
  for (const request of requests) {
    if (request.status !== "approved" && request.status !== "used" &&
        !(request.status === "cancelRequested" && request.cancellationFrom)) continue;
    for (const allocation of request.allocations) {
      const date = allocation.date;
      if (!opsDate(date)) continue;
      const kind = allocationKind(request.form, allocation) === "annual" ? "leave" : "service";
      const id = kind + ":" + request.id + ":" + date;
      events.set(id, { id, kind, title: kind === "leave" ? "연차" : "복무", start: date, end: date });
    }
  }
  return [...events.values()];
}

export function calendarTripEvents(trips: readonly Pick<Trip, "id" | "start" | "end">[]) {
  return trips.flatMap<CalendarOverlayEvent>(trip => {
    if (typeof trip.start !== "string" || typeof trip.end !== "string") return [];
    const start = trip.start.slice(0, 10), end = trip.end.slice(0, 10);
    return opsDate(start) && opsDate(end) && end >= start
      ? [{ id: "trip:" + trip.id, kind: "service", title: "출장", start, end }]
      : [];
  });
}

function academicEvents(): CalendarOverlayEvent[] {
  // Same visibility and browser storage as the academic calendar page.
  return new LocalScheduleRepository(window.localStorage).load(academicScheduleSeed).events
    .filter(event => event.academic)
    .map(event => ({ id: "academic:" + event.id, kind: "academic", title: event.text, start: event.start, end: event.end }));
}

export function useCalendarOverlays({ enabled, client, scope, active, access }: {
  enabled: boolean;
  client: SupabaseClient;
  scope: SharedDutyScope;
  active: () => boolean;
  access?: CalendarOverlayAccess;
}): OverlayResult {
  const { userId, projectId } = scope;
  const { academic = false, leave = false, service = false } = access ?? {};
  const enabledForScope = enabled && (academic || leave || service) && active();
  const key = JSON.stringify([projectId, userId, academic, leave, service]);
  const [result, setResult] = useState<{ key: string; value: OverlayResult }>();

  useEffect(() => {
    if (!enabledForScope) return;
    let disposed = false, sequence = 0;
    const leaveSource = leave ? new SupabaseLeaveRepository(client) : null;
    const serviceSource = service ? new SupabaseHrRepository(client) : null;
    const selected = { userId, projectId };
    const refresh = () => {
      if (disposed || !active()) return;
      const current = ++sequence;
      setResult({ key, value: { ...empty, loading: true } });
      const readings: { label: string; events: Promise<CalendarOverlayEvent[]> }[] = [];
      if (academic) readings.push({ label: "학사일정", events: Promise.resolve().then(academicEvents) });
      if (leaveSource) readings.push({ label: "연차·복무", events: leaveSource.load(selected).then(snapshot => calendarLeaveEvents(snapshot.requests)) });
      if (serviceSource) readings.push({ label: "출장", events: serviceSource.read(selected).then(snapshot => calendarTripEvents(snapshot.trips)) });
      void Promise.allSettled(readings.map(reading => reading.events)).then(loaded => {
        if (disposed || current !== sequence || !active()) return;
        const events: CalendarOverlayEvent[] = [], unavailable: string[] = [];
        loaded.forEach((entry, index) => {
          if (entry.status === "fulfilled") events.push(...entry.value);
          else unavailable.push(readings[index].label);
        });
        setResult({ key, value: { events, unavailable, loading: false } });
      });
    };
    const storageChanged = (event: StorageEvent) => {
      if (academic && (event.key === scheduleStorageKey || event.key === null)) refresh();
    };
    refresh();
    window.addEventListener("focus", refresh);
    window.addEventListener("storage", storageChanged);
    return () => {
      disposed = true;
      leaveSource?.dispose();
      window.removeEventListener("focus", refresh);
      window.removeEventListener("storage", storageChanged);
    };
  }, [enabledForScope, active, client, userId, projectId, academic, leave, service, key]);

  if (!enabledForScope) return empty;
  return result?.key === key ? result.value : { ...empty, loading: true };
}
