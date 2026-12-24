import { useId } from "react";
import type { DutyEditorRow } from "./shared-duty-editor";
import "./shared-duty-guide-art.css";

const palette = {
  mint: ["#8eeacb", "#27b393", "#0a7b65"],
  blue: ["#abe2ff", "#6d9df2", "#3f68b1"],
  gold: ["#fff4a1", "#ffc04c", "#e48a24"],
  paper: ["#fff", "#f6fbff", "#c8e0ef"],
};

function RepeatBadge() {
  return <g>
    <circle cx="43" cy="32" r="11" fill="#116951" stroke="white" strokeWidth="2" />
    <path className="dga-turn" d="M37 31a6 6 0 0 1 10-3l1 1m0-4v4h-4m5 4a6 6 0 0 1-10 3l-1-1m0 4v-4h4"
      stroke="white" strokeWidth="1.9" fill="none" />
  </g>;
}

export function DutyGuideArt({ step, variant }: { step: DutyEditorRow["key"]; variant: number }) {
  const id = useId();
  const tint = (color: keyof typeof palette) => "url(#" + id + "-" + color + ")";
  const alt = variant > 0;
  return <svg className="dga-art" aria-hidden="true" focusable="false" viewBox="0 0 58 48" width="58" height="48"
    strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" fill="none">
    <defs>
      {Object.entries(palette).map(([key, [top, middle, base]]) =>
        <linearGradient key={key} id={id + "-" + key} x1=".35" y1="0" x2=".6" y2="1">
          <stop stopColor={top} /><stop offset=".76" stopColor={middle} /><stop offset="1" stopColor={base} />
        </linearGradient>)}
    </defs>
    <ellipse cx="29" cy="42" rx="20" ry="3" fill="#1d6f58" opacity=".12" />
    {step === "schedule" && <g>
      <rect x="7" y="8" width="42" height="33" rx="7" fill={tint("paper")} stroke="#76a99b" />
      <path d="M7 18v-4q0-7 7-7h28q7 0 7 7v4z" fill={tint("mint")} />
      <path d="M17 5v6m22-6v6" stroke="#24594f" strokeWidth="4" />
      <path d="M15 24h26m-26 9h26" stroke="#c7deda" strokeWidth="4" strokeDasharray="1 7" />
      <rect className="dga-strip" x="12" y="20" width={alt ? 17 : 31} height="8" rx="4" fill={tint("gold")} />
      {alt && <RepeatBadge />}
    </g>}
    {step === "people" && <g>
      <path fill={tint("blue")} d="M26 34c0-17 25-17 25 0q0 4-5 4H31q-5 0-5-4" />
      <circle cx="38" cy="15" r="8" fill={tint("blue")} />
      <g className="dga-pop" fill={tint("mint")} stroke="#eff9f5" strokeWidth="1.5">
        <path d="M5 36c0-17 30-17 30 0q0 5-5 5H10q-5 0-5-5" />
        <circle cx="20" cy="15" r="10" />
      </g>
      {alt && <g className="dga-late" fill={tint("gold")} stroke="#985714" strokeWidth="1.6">
        <path d="m48 25-11 7 11 7" /><circle cx="37" cy="32" r="3.5" />
        <circle cx="48" cy="25" r="3.5" /><circle cx="48" cy="39" r="3.5" />
      </g>}
    </g>}
    {step === "stages" && <g>
      <path className="dga-line" pathLength="1" d="M10 34 28 16h18" stroke="#398c79" strokeWidth="4" />
      <circle cx="10" cy="34" r="7" fill={tint("mint")} />
      <circle cx="28" cy="16" r="7" fill={tint("blue")} className="dga-pop" />
      <circle cx="46" cy="16" r="7" fill={tint("gold")} className="dga-late" />
      {alt && <RepeatBadge />}
    </g>}
    {step === "parent" && <g>
      <rect x="10" y="5" width="38" height="13" rx="6" fill={tint("mint")} />
      <path d="M17 11h16" stroke="white" opacity=".85" />
      {!alt && <path className="dga-line" pathLength="1" d="M29 18v7M15 34v-6q0-3 3-3h22q3 0 3 3v6" stroke="#398c79" strokeWidth="3" />}
      <circle cx="15" cy="35" r="7" fill={tint("blue")} />
      <circle cx="43" cy="35" r="7" fill={tint("gold")} className="dga-late" />
    </g>}
    {step === "budget" && <g>
      <g className="dga-pop">
        <circle cx="24" cy="23" r="18" fill={tint("gold")} stroke="#d79129" />
        <circle cx="24" cy="23" r="14" stroke="#fff2b4" />
        <path d="m14 16 5 14 5-14 5 14 5-14m-21 6h22" stroke="#8f520c" strokeWidth="2.5" />
      </g>
      <circle cx="43" cy="33" r="10" fill={alt ? "#576e81" : "#087662"} stroke="white" />
      <path className="dga-line" pathLength="1" d={alt ? "M39 33h8" : "m38 33 3 3 7-7"} stroke="white" strokeWidth="3" />
    </g>}
    {step === "classification" && <g>
      <path d="M6 35V12q0-5 5-5h10l6 5h15q5 0 5 5v18z" fill={tint("blue")} />
      <rect x="11" y="15" width="32" height="14" rx="3" fill="white" />
      <path className="dga-pop" d="M6 21h43q4 0 3 4l-3 11q-1 4-5 4H13q-4 0-5-4z" fill={tint("mint")} />
      {alt && <g className="dga-late">
        <circle cx="42" cy="32" r="11" fill="#fff8aa" stroke="#b88823" />
        <path d="m37 32 3 3 7-7" stroke="#755217" strokeWidth="2.5" />
      </g>}
    </g>}
    {step === "notes" && <g>
      <rect x="9" y="6" width="34" height="36" rx="6" fill={tint("mint")} />
      <rect x="13" y="4" width="33" height="35" rx="5" fill={tint("paper")} stroke="#7daaa2" strokeWidth="1.5" />
      <path className="dga-line" pathLength="1" d="M20 14h17m-17 8h13m-13 8h8" stroke="#428477" strokeWidth="3" />
      {alt && <path d="m45 24-8 8a5 5 0 0 0 7 7l8-8a8 8 0 0 0-11-11l-9 9m13-1-5 5"
        className="dga-late" stroke="#3568b6" strokeWidth="3" />}
    </g>}
  </svg>;
}
