import type { ConfirmationProblem } from "./auth-callback";
import { signupRedirect } from "./signup-confirmation";

export type SignupLinkResult = ConfirmationProblem | "confirmed";
export let signupLinkResult: SignupLinkResult | null = null;

/** Null leaves ordinary navigation and old PKCE callbacks alone. Empty means reject and scrub. */
export function signupLinkHash(href: string): string | null {
  const url = new URL(href);
  const fragment = new URLSearchParams(url.hash.slice(1));
  if (!fragment.has("confirm_signup") && !url.searchParams.has("confirm_signup")) return null;
  if (url.origin + "/" !== signupRedirect(url.origin) || url.pathname !== "/" || url.search ||
      url.username || url.password || fragment.size !== 1) return "";
  const hash = fragment.get("confirm_signup") ?? "";
  return /^[A-Za-z0-9_-]{32,256}$/.test(hash) ? hash : "";
}

export async function prepareSignupConfirmation() {
  const hash = signupLinkHash(window.location.href);
  if (hash === null) return;
  history.replaceState(null, "", "/?view=account");
  signupLinkResult = "invalid";
  if (!hash) return;
  const host = document.getElementById("app");
  if (host) host.innerHTML = '<p role="status" style="padding:3rem 1rem;text-align:center;color:#105d50">이메일을 인증하고 있습니다.</p>';
  try {
    const { verifySignupEmail } = await import("./signup-verify");
    signupLinkResult = await verifySignupEmail(hash);
  } catch {
    // Do not expose raw provider responses or the token in diagnostics or the URL.
    signupLinkResult = "invalid";
  }
}
