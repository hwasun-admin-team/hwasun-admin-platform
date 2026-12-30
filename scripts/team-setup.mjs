#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { memberHelp, members, teamMember } from "./team-branches.mjs";

function git(args, cwd, missingAllowed = false) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (result.error || (result.status !== 0 && !(missingAllowed && result.status === 1)))
    throw new Error(result.error?.message || result.stderr.trim() || "Git command failed");
  return result.stdout.trim();
}
try {
  const [user, ...extra] = process.argv.slice(2);
  const member = teamMember(user);
  if (user && !member) throw new Error(memberHelp);
  if (!member || extra.length) throw new Error(`Usage: node scripts/team-setup.mjs <${members.join("|")}>`);
  const root = git(["rev-parse", "--show-toplevel"], process.cwd());
  const hook = path.join(root, ".githooks", "pre-push");
  if (!existsSync(hook) || !existsSync(path.join(root, "scripts", "team-push-guard.mjs")))
    throw new Error("Tracked team hooks are missing from this checkout; update the branch first");
  const configuredPath = git(["config", "--get", "core.hooksPath"], root, true);
  if (configuredPath && path.resolve(root, configuredPath) !== path.join(root, ".githooks"))
    throw new Error("An existing custom core.hooksPath must be reviewed; no hook settings changed");
  const defaultHook = path.resolve(root, git(["rev-parse", "--git-path", "hooks/pre-push"], root));
  if (!configuredPath && existsSync(defaultHook) && readFileSync(defaultHook, "utf8") !== readFileSync(hook, "utf8"))
    throw new Error("An existing default pre-push hook must be reviewed; no hook settings changed");
  if (process.platform !== "win32") chmodSync(hook, 0o755);
  git(["config", "extensions.worktreeConfig", "true"], root);
  git(["config", "--local", "core.hooksPath", ".githooks"], root);
  git(["config", "--worktree", "team.githubUser", member], root);
  console.log(`Local team hooks enabled for ${member}. GitHub server rules remain necessary; local hooks can be bypassed.`);
} catch (error) {
  console.error(`Team setup stopped: ${error.message}`);
  process.exitCode = 1;
}
