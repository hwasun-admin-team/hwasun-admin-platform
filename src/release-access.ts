/** The hosted app always requires a verified session, even on preview routes. */
export function requiresLoginEntry(cloudMode: boolean, authenticated: boolean, page: string): boolean {
  return cloudMode && !authenticated && !["내 계정", "계정 생성"].includes(page);
}
