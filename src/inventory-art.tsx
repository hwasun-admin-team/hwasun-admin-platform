import { useId } from "react";

// Small, locally drawn illustrations. All labels live outside the decorative SVGs.
const colors = {
  parcel: ["#ffdd8d", "#fa9850", "#c76531"],
  receive: ["#87ebbe", "#18b38a", "#087b67"],
  scan: ["#96d9ff", "#5588eb", "#3058b3"],
  stock: ["#d9cbff", "#9774eb", "#6140bb"],
  quarterly: ["#ffce93", "#ff8058", "#ce4638"],
  shortage: ["#ffe180", "#ffae25", "#db730c"],
  expiry: ["#ffac9a", "#fb6968", "#c44749"],
};
type Kind = keyof typeof colors;

function Face() {
  return <g fill="#3b302f">
    {[24, 41].map(x => <g key={x}>
      <ellipse cx={x} cy="40" rx="2.35" ry="3.5" />
      <circle cx={x - .6} cy="38.6" r=".85" fill="white" />
    </g>)}
    <path d="M29.5 44q3 3.8 6 0" stroke="currentColor" fill="none" strokeWidth="2" strokeLinecap="round" />
    <g fill="#f07756" opacity=".8"><ellipse cx="18" cy="45" rx="4" ry="2.7" /><ellipse cx="47" cy="45" rx="4" ry="2.7" /></g>
  </g>;
}

export function InventoryArt({ kind }: { kind: Kind }) {
  const id = useId();
  const [top, mid, end] = colors[kind];
  const body = `url(#${id})`;
  const paper = `url(#${id}-paper)`;
  return <svg className="si-art" aria-hidden="true" focusable="false" viewBox="0 0 64 64" width="54" height="54">
    <defs>
      <linearGradient id={id} x1=".25" y1="0" x2=".7" y2="1">
        <stop stopColor={top} /><stop offset=".86" stopColor={mid} /><stop offset="1" stopColor={end} />
      </linearGradient>
      <linearGradient id={id + "-paper"} x1=".3" y1=".2" x2=".8" y2="1">
        <stop stopColor="#fff" /><stop offset="1" stopColor="#e0eef6" />
      </linearGradient>
    </defs>
    {kind === "parcel" && <g>
      <path d="M32 20Q13 17 17 6Q31 3 32 20" fill="#47bd82" />
      <path d="M31 20Q30 2 48 3Q49 18 31 20" fill="#1b996c" />
      <path d="M6 27l7-10q1-2 5-2h28q4 0 5 2l7 10v22q0 9-9 9H15q-9 0-9-9Z" fill={body} />
      <path d="M7 27h50" stroke="#cf773e" strokeWidth="2" />
      <path d="M28 15h8l2 12v7l-6-2-6 2v-7Z" fill="#fff1c5" />
      <path d="M10 32v10" stroke="#fff" strokeWidth="2.7" opacity=".45" strokeLinecap="round" />
      <Face />
    </g>}
    {kind === "receive" && <g transform="rotate(-8 30 31)">
      <rect x="10" y="7" width="40" height="51" rx="8" fill={body} />
      <rect x="14" y="11" width="32" height="42" rx="5" fill={paper} />
      <path d="M21 22h17m-17 8h13m-13 8h6" stroke={mid} strokeWidth="3.7" strokeLinecap="round" />
      <circle cx="46" cy="46" r="14" fill={end} />
      <circle cx="46" cy="44" r="13" fill={body} />
      <path d="M40 44h12m-6-6v12" stroke="white" strokeWidth="4" strokeLinecap="round" />
    </g>}
    {kind === "scan" && <g>
      <rect x="3" y="13" width="36" height="34" rx="7" fill={body} />
      <path d="M38 23h10q4 0 6 4l6 10v9a5 5 0 0 1-5 5H34V27q0-4 4-4" fill="#ffbb51" />
      <path d="M40 28h8q2 0 3 2l4 8H40Z" fill="#f3fcff" />
      <path d="M8 45h48" stroke={end} strokeWidth="6" strokeLinecap="round" />
      <path d="M12 23h14m-14 7h7" stroke="white" strokeWidth="3.6" strokeLinecap="round" opacity=".9" />
      {[16, 47].map(x => <g key={x}><circle cx={x} cy="48" r="8.3" fill="#344960" /><circle cx={x} cy="48" r="3.5" fill={paper} /></g>)}
    </g>}
    {kind === "stock" && <g transform="rotate(5 32 32)">
      <rect x="10" y="9" width="44" height="49" rx="9" fill={end} />
      {[7, 32].map(y => <g key={y}>
        <rect x="9" y={y} width="46" height="23" rx="7" fill={body} />
        <rect x="22" y={y+7} width="20" height="7" rx="3.5" fill={end} />
        <rect x="24" y={y+7} width="16" height="4" rx="2" fill={paper} />
      </g>)}
    </g>}
    {kind === "quarterly" && <g transform="rotate(7 32 32)">
      <rect x="11" y="8" width="42" height="51" rx="8" fill={body} />
      <rect x="16" y="13" width="32" height="40" rx="5" fill={paper} />
      <rect x="23" y="5" width="18" height="11" rx="4" fill={end} />
      <rect x="26" y="7" width="12" height="4" rx="2" fill={top} />
      <path d="M22 30l6 6 13-13" fill="none" stroke="#149978" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M24 44h16" stroke="#a0bcc6" strokeWidth="4" strokeLinecap="round" />
    </g>}
    {kind === "shortage" && <g transform="rotate(-12 32 32)">
      <circle cx="32" cy="49" r="9" fill={end} />
      <circle cx="32" cy="11" r="6" fill={end} />
      <path d="M14 30A18 18 0 0 1 50 30q0 8 5 12t-2 8H11q-7-4-2-8t5-12" fill={body} />
      <path d="M21 29q0-7 7-10" stroke="#fff1b2" strokeWidth="4" strokeLinecap="round" fill="none" />
    </g>}
    {kind === "expiry" && <g transform="rotate(6 32 32)">
      <rect x="7" y="12" width="50" height="46" rx="10" fill={end} />
      <rect x="7" y="10" width="50" height="45" rx="9" fill={paper} />
      <path d="M7 26v-7a9 9 0 0 1 9-9h32a9 9 0 0 1 9 9v7" fill={body} />
      <path d="M20 7v9M44 7v9" stroke="#495469" strokeWidth="5" strokeLinecap="round" />
      <circle cx="32" cy="40" r="11" fill={mid} />
      <path d="M32 34v6l4 2" fill="none" stroke="white" strokeWidth="3.3" strokeLinecap="round" />
    </g>}
  </svg>;
}
