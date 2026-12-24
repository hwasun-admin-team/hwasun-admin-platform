// Each illustration sits beside a text label. Keep the silhouettes simple at 26px.
type Artwork = {
  colors: [string, string, string];
  draw: (paint: string, edge: string) => string;
};

const artwork: Record<string, Artwork> = {
  notifications: {
    colors: ["#fff49a", "#ffb523", "#e8790b"],
    draw: (paint, edge) => `
      <g transform="rotate(-11 32 32)">
        <circle cx="32" cy="10" r="7" fill="${edge}"/>
        <circle cx="32" cy="10" r="3.5" fill="#ffdc74"/>
        <circle cx="32" cy="50" r="10" fill="#c86010"/>
        <circle cx="32" cy="49" r="8" fill="${paint}"/>
        <path d="M13 31a19 19 0 0 1 38 0q0 8 5 12c5 5 2 10-4 10H12c-6 0-9-5-4-10q5-4 5-12" fill="${edge}"/>
        <path d="M13 29a19 19 0 0 1 38 0q0 8 5 12c5 5 2 9-4 9H12c-6 0-9-4-4-9q5-4 5-12" fill="${paint}"/>
        <path d="M20 29q0-8 8-12m-15 27h18" stroke="#fff8bc" stroke-width="4" fill="none"/>
      </g>`,
  },
  dashboard: {
    colors: ["#89dcff", "#4688f5", "#214bb0"],
    draw: (paint, edge) => `
      <rect x="5" y="7" width="24" height="26" rx="7" fill="${edge}"/>
      <rect x="5" y="5" width="24" height="25" rx="7" fill="${paint}"/>
      <rect x="35" y="6" width="24" height="18" rx="7" fill="#ef9030"/>
      <rect x="35" y="4" width="24" height="17" rx="7" fill="#ffcb58"/>
      <rect x="5" y="40" width="24" height="20" rx="7" fill="#0a907f"/>
      <rect x="5" y="37" width="24" height="20" rx="7" fill="#38ceaf"/>
      <rect x="35" y="31" width="24" height="29" rx="7" fill="${edge}"/>
      <rect x="35" y="28" width="24" height="29" rx="7" fill="${paint}"/>
      <path d="M12 12h9m21 23h9" stroke="#fff" opacity=".7" stroke-width="3"/>`,
  },
  approval: {
    colors: ["#a1edcf", "#14b689", "#077860"],
    draw: (paint, edge) => `
      <g transform="rotate(-7 32 32)">
        <rect x="8" y="7" width="42" height="52" rx="8" fill="${paint}"/>
        <rect x="13" y="12" width="32" height="41" rx="5" fill="#fff"/>
        <rect x="19" y="4" width="20" height="11" rx="4" fill="${edge}"/>
        <path d="M20 24h17M20 33h10" stroke="#7daab0" stroke-width="4"/>
        <circle cx="45" cy="45" r="15" fill="${edge}"/>
        <circle cx="45" cy="43" r="14" fill="${paint}"/>
        <path d="m38 43 5 5 9-10" fill="none" stroke="#fff" stroke-width="4.5"/>
      </g>`,
  },
  education: {
    colors: ["#c7baff", "#795ce4", "#472c9e"],
    draw: (paint, edge) => `
      <path d="M13 26h38v19q-19 18-38 0Z" fill="${paint}"/>
      <path d="M13 27h38v8l-19 9-19-9Z" fill="${edge}"/>
      <path d="m4 22 26-13q2-1 4 0l26 13q4 2 0 6L34 40q-2 1-4 0L4 28q-4-4 0-6" fill="${edge}"/>
      <path d="M4 21 30 8q2-1 4 0l26 13q4 2 0 4L34 37q-2 1-4 0L4 25q-4-2 0-4" fill="${paint}"/>
      <path d="m32 22 23 10v13" fill="none" stroke="#ffca4c" stroke-width="4"/>
      <circle cx="32" cy="22" r="4" fill="#ffdf73"/>
      <path d="M51 44q4-6 8 0l2 9q-6 4-12 0Z" fill="#ffa927"/>`,
  },
  learners: {
    colors: ["#ffba92", "#ff8061", "#d54d38"],
    draw: (paint, edge) => `
      <circle cx="32" cy="19" r="15" fill="#ffca86"/>
      <path d="M17 21C12 3 33-2 39 6q12 0 8 17-10-2-14-10-6 8-16 8" fill="#81523b"/>
      <path d="M26 23v1m12-1v1" stroke="#532f28" stroke-width="4"/>
      <path d="M5 30q13-2 27 5 14-7 27-5v25q-13-1-27 5-14-6-27-5Z" fill="${edge}"/>
      <path d="M5 27q13-2 27 5 14-7 27-5v25q-13-1-27 5-14-6-27-5Z" fill="${paint}"/>
      <path d="M32 33v22M12 35l11 2m18 0 11-2" stroke="#fff1d5" stroke-width="3.5"/>
      <circle cx="7" cy="44" r="5.5" fill="#ffce87"/><circle cx="57" cy="44" r="5.5" fill="#ffce87"/>`,
  },
  instructors: {
    colors: ["#7be7cb", "#139f8b", "#09665e"],
    draw: (paint, edge) => `
      <rect x="4" y="7" width="55" height="40" rx="6" fill="#b96c31"/>
      <rect x="4" y="5" width="55" height="39" rx="6" fill="#ffbe67"/>
      <rect x="8" y="9" width="47" height="31" rx="3" fill="${paint}"/>
      <path d="M15 17h20m-20 9h10" stroke="#fff" stroke-width="4"/>
      <path d="m14 34 14 20" stroke="${edge}" stroke-width="5"/>
      <path d="M24 58q1-18 18-18t18 18q-18 5-36 0" fill="#3b73cb"/>
      <circle cx="42" cy="33" r="12" fill="#ffd090"/>
      <path d="M29 33C27 15 54 13 55 31q-7-1-10-6-5 6-16 8" fill="#4b3944"/>`,
  },
  hr: {
    colors: ["#91ceff", "#4e87e3", "#29519d"],
    draw: (paint, edge) => `
      <rect x="5" y="13" width="54" height="45" rx="8" fill="${paint}"/>
      <rect x="9" y="18" width="46" height="34" rx="5" fill="#fafcff"/>
      <rect x="23" y="5" width="18" height="17" rx="5" fill="${edge}"/>
      <path d="M29 11h6" stroke="#b8dcfc" stroke-width="4"/>
      <circle cx="22" cy="31" r="6" fill="${paint}"/>
      <path d="M13 46a9 8 0 0 1 18 0Z" fill="${paint}"/>
      <path d="M37 32h11m-11 9h8" stroke="#6ba0bf" stroke-width="4"/>`,
  },
  finance: {
    colors: ["#fff290", "#ffb830", "#dc7b18"],
    draw: (paint, edge) => `
      <rect x="4" y="12" width="51" height="44" rx="9" fill="#097466"/>
      <path d="m9 22 32-18 9 18Z" fill="#74deab" stroke="#239767" stroke-width="3"/>
      <rect x="4" y="20" width="53" height="37" rx="8" fill="#32bc95"/>
      <path d="M12 26h37" stroke="#94ebbe" stroke-width="3"/>
      <rect x="37" y="31" width="24" height="14" rx="6" fill="#096c62"/>
      <circle cx="45" cy="38" r="3.5" fill="#fce28a"/>
      <circle cx="21" cy="43" r="18" fill="${edge}"/>
      <circle cx="21" cy="41" r="17" fill="${paint}"/>
      <path d="m12 35 5 13 4-12 4 12 5-13M11 40h20" stroke="#995016" stroke-width="3" fill="none"/>`,
  },
  duty: {
    colors: ["#ffafac", "#ef607d", "#be3655"],
    draw: (paint, edge) => `
      <rect x="5" y="11" width="54" height="48" rx="9" fill="${edge}"/>
      <rect x="7" y="12" width="50" height="43" rx="7" fill="#fff8f4"/>
      <path d="M5 26V18q0-9 9-9h36q9 0 9 9v8Z" fill="${paint}"/>
      <path d="M19 6v10M45 6v10" stroke="#534769" stroke-width="7"/>
      <path d="M15 34h8m-8 9h8" stroke="#7b99b0" stroke-width="4"/>
      <path d="m31 40 6 6 11-13" stroke="#0b9b74" stroke-width="5" fill="none"/>`,
  },
  operations: {
    colors: ["#fff0b7", "#ffbe69", "#c88137"],
    draw: (paint, edge) => `
      <path d="M32 5v12" stroke="#446690" stroke-width="4"/>
      <path d="M33 3l16 4-16 5" fill="#14aa8b"/>
      <rect x="8" y="24" width="48" height="34" rx="5" fill="${paint}"/>
      <path d="M4 26 30 12q2-1 4 0l26 14q3 5-2 5H6q-5 0-2-5" fill="#cd5247"/>
      <path d="M4 24 30 10q2-1 4 0l26 14q3 4-2 4H6q-5 0-2-4" fill="#ff7965"/>
      <circle cx="32" cy="21" r="5" fill="white"/>
      <path d="M15 36h6m22 0h6M15 46h6m22 0h6" stroke="#4d91b5" stroke-width="5"/>
      <path d="M26 57V43a6 6 0 0 1 12 0v14" fill="#406190"/>
      <path d="M6 57h52" stroke="#475c75" stroke-width="5"/>`,
  },
  documents: {
    colors: ["#fff29a", "#ffc145", "#d88c20"],
    draw: (paint, edge) => `
      <path d="M4 16q0-7 7-7h12l8 7h20q6 0 6 6v27q0 7-7 7H11q-7 0-7-7Z" fill="${edge}"/>
      <rect x="10" y="20" width="42" height="25" rx="4" fill="#fff"/>
      <rect x="14" y="24" width="39" height="24" rx="4" fill="#cde8ff"/>
      <path d="M6 50 10 33q1-5 7-5h39q6 0 5 6l-5 18q-1 5-7 5H11q-6 0-5-7Z" fill="${paint}"/>
      <path d="M16 35h14" stroke="white" stroke-width="4"/>`,
  },
  evaluation: {
    colors: ["#a1f0c4", "#21b78c", "#087969"],
    draw: paint => `
      <rect x="6" y="38" width="13" height="20" rx="4" fill="#4685e3"/>
      <rect x="25" y="29" width="13" height="29" rx="4" fill="#9c71dd"/>
      <rect x="44" y="19" width="13" height="39" rx="4" fill="${paint}"/>
      <path d="M9 31 22 18l9 3L48 7m-10 0h11v9" stroke="#e48b11" stroke-width="6" fill="none"/>
      <path d="M10 43h5m14-9h5m14-10h5" stroke="white" opacity=".72" stroke-width="3"/>`,
  },
  development: {
    colors: ["#daceff", "#926dee", "#563baa"],
    draw: (paint, edge) => `
      <path d="M19 40Q6 45 4 60q17-2 21-14" fill="#ff9a22"/>
      <path d="M19 44q-7 5-8 10 6-1 11-8" fill="#ffec87"/>
      <path d="M21 42 3 35q3-14 25-13l13 15q0 21-13 24Z" fill="${edge}"/>
      <path d="M14 35Q30 3 60 4q1 30-31 46Z" fill="${paint}"/>
      <path d="M42 8q8-4 18-4 0 10-4 18Z" fill="#ff8470"/>
      <circle cx="37" cy="27" r="8" fill="#48bfea" stroke="white" stroke-width="4"/>`,
  },
  settings: {
    colors: ["#b9dbff", "#6485be", "#384b81"],
    draw: (paint, edge) => `
      <path d="m27 6 10 0 2 7 5 2 7-3 6 8-4 6 1 5 7 4-2 10-8 1-3 4 1 7-9 4-5-6h-6l-5 6-9-4 1-7-3-4-8-1-2-10 7-4 1-5-4-6 6-8 7 3 5-2Z" fill="${edge}"/>
      <path d="M27 3h10l2 7 5 2 7-3 6 8-4 6 1 5 7 4-2 10-8 1-3 4 1 7-9 4-5-6h-6l-5 6-9-4 1-7-3-4-8-1-2-10 7-4 1-5-4-6 6-8 7 3 5-2Z" fill="${paint}"/>
      <circle cx="32" cy="30" r="13" fill="${edge}"/>
      <circle cx="32" cy="31" r="9" fill="#eff7ff"/>`,
  },
  help: {
    colors: ["#aee8ff", "#3da6de", "#266499"],
    draw: (paint, edge) => `
      <circle cx="32" cy="34" r="27" fill="${edge}"/>
      <circle cx="32" cy="31" r="27" fill="${paint}"/>
      <path d="M23 23c0-12 20-12 18 0-1 6-9 6-9 12" fill="none" stroke="white" stroke-width="6"/>
      <circle cx="32" cy="45" r="3.5" fill="white"/>`,
  },
};

let artId = 0;
export function navigationArt(key: string): string {
  const { colors: [light, mid, edge], draw } = Object.hasOwn(artwork, key) ? artwork[key] : artwork.documents;
  const id = "admin-art-" + ++artId;
  return `<svg class="admin-menu-art" aria-hidden="true" focusable="false" width="28" height="28" viewBox="0 0 64 64" stroke-linecap="round" stroke-linejoin="round">
    <defs><linearGradient id="${id}" x1=".25" y1="0" x2=".65" y2="1">
      <stop stop-color="${light}"/><stop offset=".75" stop-color="${mid}"/><stop offset="1" stop-color="${edge}"/>
    </linearGradient></defs>
    ${draw("url(#" + id + ")", edge)}
  </svg>`;
}
