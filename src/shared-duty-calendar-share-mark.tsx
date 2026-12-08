import "./shared-duty-calendar-share-mark.css";

export function CalendarShareMark({ place, showLabel = false }: { showLabel?: boolean; place: "date" | "ribbon" | "agenda" | "overflow" | "drawer" }) {
  return <span className="shared-calendar-scope-mark" role={showLabel ? undefined : "img"} aria-label={showLabel ? undefined : "팀 공유"}
    title={showLabel ? undefined : "팀 공유"} data-labelled={showLabel || undefined}
    data-calendar-share-mark={place} data-calendar-shared-date={place === "date" ? "" : undefined}
    data-calendar-shared-ribbon={place === "ribbon" ? "" : undefined} data-agenda-shared={place === "agenda" ? "" : undefined}>
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <circle cx="9" cy="8" r="3" /><path d="M3 20v-3a6 6 0 0 1 12 0v3M16 5a3 3 0 0 1 0 6M17 14a5 5 0 0 1 4 5" />
    </svg>
    {showLabel && <span>팀 공유</span>}
  </span>;
}
