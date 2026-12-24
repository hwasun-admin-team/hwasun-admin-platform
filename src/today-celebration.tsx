import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";

type Props = { title: string; remaining: number | null; origin?: { x: number; y: number } };

// Stable trajectories keep the burst intact when the live task list refreshes.
const colors = ["#00a883", "#ffac29", "#448deb", "#f36c72", "#945fd3"];
const confetti = Array.from({ length: 24 }, (_, i) => {
  const angle = i * Math.PI / 12;
  const reach = 76 + i * 47 % 70;
  const x = Math.cos(angle) * reach;
  const y = Math.sin(angle) * reach - 46;
  return <i key={i} style={{
    "--burst-x": x + "px", "--burst-y": y + "px", "--spin": (i % 2 ? 300 : -225) + "deg",
    backgroundColor: colors[i % colors.length], animationDelay: (i * 37 % 125) + "ms",
  } as CSSProperties}/>;
});

export function TodayCelebration({ title, remaining, origin }: Props) {
  const layer = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);
  useLayoutEffect(() => {
    // Derive the position in the current panel, including a picture-in-picture window.
    if (!origin || !layer.current) return;
    const bounds = layer.current.getBoundingClientRect();
    layer.current.style.setProperty("--tap-x", (origin.x - bounds.left) + "px");
    layer.current.style.setProperty("--tap-y", (origin.y - bounds.top) + "px");
  }, [origin]);
  // Populate the live region after mounting so assistive technology announces it.
  useEffect(() => setShown(true), []);
  const last = remaining === 0;
  return <div className="today-celebration" ref={layer} data-last={last || undefined}>
    <div className="tc-burst" aria-hidden="true">{confetti}</div>
    {last && <div className="tc-burst tc-finale" aria-hidden="true">{confetti}</div>}
    <div role="status" aria-live="polite" aria-atomic="true" data-status-toast="inline">
      {shown && <div className="tc-result">
        <svg width="46" height="46" viewBox="0 0 48 48" aria-hidden="true">
          <circle cx="23" cy="25" r="19" fill="#123d35"/>
          <circle cx="23" cy="23" r="19" fill={last ? "#ffdc7d" : "#89f3ce"}/>
          <path d="M14 23l6 6 12-13" fill="none" stroke="#064d3f" strokeWidth="4"
            strokeLinecap="round" strokeLinejoin="round" pathLength="1"/>
          <path fill="white" d="M39 0q0 8 8 8-8 0-8 8 0-8-8-8 8 0 8-8M6 31q0 6 6 6-6 0-6 6 0-6-6-6 6 0 6-6"/>
        </svg>
        <div>
          <strong>{last ? "오늘 할 일을 모두 마쳤어요!" : "업무 완료!"}</strong>
          {!last && remaining !== null && <span>남은 업무 {remaining}건</span>}
          <div className="tc-title">{title}</div>
        </div>
      </div>}
    </div>
  </div>;
}
