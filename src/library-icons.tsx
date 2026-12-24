const drawings = {
  report: <path d="M3 3v18h18M8 16v-5m5 5V5m5 11V8" />,
  print: <path d="M6 9V3h12v6M6 17H3V9h18v8h-3m-12-3h12v7H6zM17 11h1" />,
  reviews: <path d="M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-8l-5 4v-4H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm3 5h8m-8 4h5" />,
  scan: <path d="M8 3H3v5m13-5h5v5M3 16v5h5m8 0h5v-5M7 8v8m3-8v8m4-8v8m3-8v8" />,
  prev: <path d="m15 5-7 7 7 7" />,
  next: <path d="m9 5 7 7-7 7" />,
  arrow: <path d="M4 12h16m-6-6 6 6-6 6" />,
  ledger: <path d="M12 6c-3-2-6-2.5-10-1v14c4-1.5 7-1 10 1 3-2 6-2.5 10-1V5c-4-1.5-7-1-10 1Zm0 0v14" />,
  labels: <path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h4m0-3v1m-7 3v3h2m3 0h2" />,
  circulation: <><rect x="2" y="4" width="20" height="16" rx="2" /><circle cx="8" cy="10" r="2.2" /><path d="M5 16c.6-3.2 5.4-3.2 6 0m3-6h5m-5 4h4" /></>,
  audit: <><path d="M3 4h4v15H3zM7 6h4v13H7zM12 5l4-1 4 14-4 1zM2 20h20" /></>,
  search: <><circle cx="10.5" cy="10.5" r="7" /><path d="m16 16 5 5" /></>,
  refresh: <path d="M20.5 10a8.5 8.5 0 1 0-1 6M21 4v6h-6" />,
  add: <path d="M5 12h14M12 5v14" />,
  sort: <path d="M3 6h18M3 12h12M3 18h6" />,
  check: <path d="m5 12 5 5 9-10" />,
  clear: <path d="m6 6 12 12M18 6 6 18" />,
};

export function LibraryIcon({ name }: { name: keyof typeof drawings }) {
  return <svg className="lb-icon" aria-hidden="true" viewBox="0 0 24 24" width="20" height="20"
    fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    {drawings[name]}
  </svg>;
}
