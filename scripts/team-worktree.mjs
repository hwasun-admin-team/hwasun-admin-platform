#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import path from "node:path";

const members = ["wngk1149-spec", "OHJOOHEE", "wwemy28-dev"];
function git(args, cwd) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (result.error || result.status !== 0)
    throw new Error(result.error?.message || result.stderr.trim() || "Git command failed");
  return result.stdout.trim();
}
function canonicalPath(candidate) {
  let ancestor = path.resolve(candidate);
  const suffix = [];
  while (!existsSync(ancestor)) {
    suffix.unshift(path.basename(ancestor));
    const parent = path.dirname(ancestor);
    if (parent === ancestor) throw new Error("Cannot resolve worktree parent");
    ancestor = parent;
  }
  return path.join(realpathSync(ancestor), ...suffix);
}
function contains(parent, child) {
  const relative = path.relative(parent, child);
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
}

let root;
let temporaryRef;
try {
  const [user, task, ...extra] = process.argv.slice(2);
  const member = members.find((value) => value.toLowerCase() === user?.toLowerCase());
  if (!member || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(task ?? "") || task.length > 64 || extra.length)
    throw new Error(`Usage: node scripts/team-worktree.mjs <${members.join("|")}> <task-slug, max 64 characters>`);
  root = realpathSync(git(["rev-parse", "--show-toplevel"], process.cwd()));
  const branch = `collab/${member}/${task}`;
  git(["check-ref-format", "--branch", branch], root);
  const destination = canonicalPath(path.join(path.dirname(root), `${path.basename(root)}-worktrees`, member, task));
  if (existsSync(destination)) throw new Error(`Destination already exists: ${destination}`);
  const worktrees = git(["worktree", "list", "--porcelain", "-z"], root)
    .split("\0").filter((field) => field.startsWith("worktree "))
    .map((field) => canonicalPath(field.slice(9)));
  if (worktrees.some((worktree) => contains(worktree, destination) || contains(destination, worktree)))
    throw new Error("A new worktree must not overlap any existing worktree");

  // A unique fetch ref avoids concurrent commands racing over the shared FETCH_HEAD.
  temporaryRef = `refs/team-start/${randomUUID()}`;
  git(["fetch", "--no-tags", "--no-write-fetch-head", "origin", `refs/heads/develop:${temporaryRef}`], root);
  const start = git(["rev-parse", "--verify", `${temporaryRef}^{commit}`], root);
  mkdirSync(path.dirname(destination), { recursive: true });
  // Git refuses duplicate branches and worktree registrations. Never use --force or reset.
  git(["worktree", "add", "--no-track", "-b", branch, destination, start], root);
  // Ordinary --local settings are shared by linked worktrees. Keep each actor
  // in their worktree's config rather than changing a teammate's identity.
  git(["config", "extensions.worktreeConfig", "true"], root);
  git(["config", "--worktree", "team.githubUser", member], destination);
  console.log(JSON.stringify({ branch, path: destination, base: "origin/develop", commit: start }, null, 2));
  console.log("Run npm ci in the new directory. Copy no existing .env or credentials automatically.");
} catch (error) {
  console.error(`Worktree creation stopped: ${error.message}`);
  process.exitCode = 1;
} finally {
  if (temporaryRef && root) {
    const cleanup = spawnSync("git", ["update-ref", "-d", temporaryRef], { cwd: root, encoding: "utf8" });
    if (cleanup.status !== 0) {
      console.error(`Temporary local ref cleanup failed: ${temporaryRef}`);
      process.exitCode = 1;
    }
  }
}
