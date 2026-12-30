import test from "node:test";
import { members, taskBranchOwner } from "../scripts/team-branches.mjs";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const project = fileURLToPath(new URL("../", import.meta.url));
const worktreeScript = path.join(project, "scripts/team-worktree.mjs");
const guardScript = path.join(project, "scripts/team-push-guard.mjs");
const setupScript = path.join(project, "scripts/team-setup.mjs");
const zero = "0".repeat(40);
function run(command, args, cwd, env, input) {
  return spawnSync(command, args, { cwd, env, input, encoding: "utf8" });
}
function fixture(t) {
  const directory = mkdtempSync(path.join(tmpdir(), "hwasun-team-test-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const config = path.join(directory, "empty-config");
  writeFileSync(config, "");
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: config,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Team test",
    GIT_AUTHOR_EMAIL: "team-test@example.invalid",
    GIT_COMMITTER_NAME: "Team test",
    GIT_COMMITTER_EMAIL: "team-test@example.invalid",
  };
  const git = (args, cwd = directory) => {
    const result = run("git", args, cwd, env);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  const remote = path.join(directory, "remote.git");
  const repository = path.join(directory, "shared repository");
  git(["init", "--bare", "--initial-branch=develop", remote]);
  git(["clone", remote, repository]);
  writeFileSync(path.join(repository, "README.md"), "base\n");
  git(["add", "README.md"], repository);
  git(["commit", "-m", "base"], repository);
  git(["push", "origin", "develop"], repository);
  const base = git(["rev-parse", "HEAD"], repository);
  const create = (...args) => run(process.execPath, [worktreeScript, ...args], repository, env);
  const guard = (records) => run(process.execPath, [guardScript], repository, env, records);
  return { directory, repository, remote, env, git, base, create, guard };
}
function created(result) {
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout.match(/^\{[\s\S]*?\n\}/)[0]);
}
function record(branch, localSha, remoteSha = zero, localBranch = branch) {
  return `refs/heads/${localBranch} ${localSha} refs/heads/${branch} ${remoteSha}\n`;
}

test("worktree creation preserves shared edits and starts from newly fetched develop", (t) => {
  const f = fixture(t);
  const publisher = path.join(f.directory, "publisher");
  f.git(["clone", f.remote, publisher]);
  writeFileSync(path.join(publisher, "new.txt"), "new develop\n");
  f.git(["add", "new.txt"], publisher);
  f.git(["commit", "-m", "advance develop"], publisher);
  f.git(["push", "origin", "develop"], publisher);
  const latest = f.git(["rev-parse", "HEAD"], publisher);
  writeFileSync(path.join(f.repository, "README.md"), "unfinished shared edit\n");
  writeFileSync(path.join(f.repository, ".env.local"), "TEST_ONLY=do-not-copy\n");
  const worktree = created(f.create("ohjoohee", "navigation"));
  assert.equal(worktree.branch, "collab/OHJOOHEE/navigation");
  assert.equal(worktree.commit, latest);
  assert.equal(f.git(["rev-parse", "HEAD"], worktree.path), latest);
  assert.equal(f.git(["config", "--get", "team.githubUser"], worktree.path), "OHJOOHEE");
  assert.equal(f.git(["branch", "--show-current"], f.repository), "develop");
  assert.equal(readFileSync(path.join(f.repository, "README.md"), "utf8"), "unfinished shared edit\n");
  assert.equal(f.git(["ls-files", ".env.local"], worktree.path), "");
  assert.throws(() => readFileSync(path.join(worktree.path, ".env.local")));
  assert.equal(f.git(["for-each-ref", "refs/team-start"], f.repository), "");
});

test("duplicate worktrees and existing branches are refused without overwriting", (t) => {
  const f = fixture(t);
  const first = created(f.create("wwemy28-dev", "feedback"));
  writeFileSync(path.join(first.path, "unfinished.txt"), "keep me");
  assert.notEqual(f.create("wwemy28-dev", "feedback").status, 0);
  assert.equal(readFileSync(path.join(first.path, "unfinished.txt"), "utf8"), "keep me");
  f.git(["branch", "collab/OHJOOHEE/existing"], f.repository);
  assert.notEqual(f.create("OHJOOHEE", "existing").status, 0);
  assert.equal(f.git(["for-each-ref", "refs/team-start"], f.repository), "");
});

test("invalid identities, paths and unavailable develop stop before worktree creation", (t) => {
  const f = fixture(t);
  for (const args of [["outsider", "task"], ["OHJOOHEE", "../escape"], ["OHJOOHEE", "bad/task"], ["OHJOOHEE", "task", "extra"]])
    assert.notEqual(f.create(...args).status, 0);
  f.git(["remote", "set-url", "origin", path.join(f.directory, "missing.git")], f.repository);
  assert.notEqual(f.create("OHJOOHEE", "valid").status, 0);
  assert.equal(f.git(["for-each-ref", "refs/heads/collab", "refs/team-start"], f.repository), "");
  assert.equal(f.git(["worktree", "list", "--porcelain"], f.repository).match(/^worktree /gm).length, 1);
});

test("a symlink that would nest work under the shared directory is refused", (t) => {
  const f = fixture(t);
  const parent = path.join(f.directory, "shared repository-worktrees");
  try { symlinkSync(f.repository, parent, process.platform === "win32" ? "junction" : "dir"); }
  catch (error) { if (error.code === "EPERM") { t.skip("Symlinks unavailable"); return; } throw error; }
  const result = f.create("OHJOOHEE", "nested");
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /overlap/);
});

test("concurrent tasks create distinct branches without a shared fetch-ref race", async (t) => {
  const f = fixture(t);
  const start = (user, task) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [worktreeScript, user, task], { cwd: f.repository, env: f.env });
    let stdout = "", stderr = "";
    child.stdout.on("data", (data) => { stdout += data; });
    child.stderr.on("data", (data) => { stderr += data; });
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
  const [a, b] = (await Promise.all([start("OHJOOHEE", "task-a"), start("wwemy28-dev", "task-b")])).map(created);
  assert.notEqual(a.path, b.path);
  assert.notEqual(a.branch, b.branch);
  assert.equal(a.commit, f.base);
  assert.equal(b.commit, f.base);
  assert.equal(f.git(["config", "--get", "team.githubUser"], a.path), "OHJOOHEE");
  assert.equal(f.git(["config", "--get", "team.githubUser"], b.path), "wwemy28-dev");
  assert.equal(f.git(["for-each-ref", "refs/team-start"], f.repository), "");
});

test("push guard refuses shared branches, tags, deletions and cross-owner pushes", (t) => {
  const f = fixture(t);
  for (const branch of ["main", "develop", "release", "release/2026-11", "codex/legacy", "collab/outsider/task"])
    assert.notEqual(f.guard(record(branch, f.base)).status, 0);
  assert.notEqual(f.guard(`refs/tags/v1 ${f.base} refs/tags/v1 ${zero}\n`).status, 0);
  assert.notEqual(f.guard(record("collab/OHJOOHEE/task", zero, f.base)).status, 0);
  assert.notEqual(f.guard(record("collab/OHJOOHEE/task", f.base, zero, "collab/wwemy28-dev/task")).status, 0);
  f.git(["config", "team.githubUser", "OHJOOHEE"], f.repository);
  assert.equal(f.guard(record("collab/OHJOOHEE/task", f.base)).status, 0);
  assert.notEqual(f.guard(record("collab/wwemy28-dev/task", f.base)).status, 0);
});

test("push guard permits fast-forward task updates and refuses divergent history", (t) => {
  const f = fixture(t);
  writeFileSync(path.join(f.repository, "first.txt"), "first");
  f.git(["add", "first.txt"], f.repository);
  f.git(["commit", "-m", "first"], f.repository);
  const first = f.git(["rev-parse", "HEAD"], f.repository);
  assert.equal(f.guard(record("collab/OHJOOHEE/task", first, f.base)).status, 0);
  f.git(["switch", "--detach", f.base], f.repository);
  writeFileSync(path.join(f.repository, "second.txt"), "second");
  f.git(["add", "second.txt"], f.repository);
  f.git(["commit", "-m", "second"], f.repository);
  const second = f.git(["rev-parse", "HEAD"], f.repository);
  assert.notEqual(f.guard(record("collab/OHJOOHEE/task", second, first)).status, 0);
  assert.notEqual(f.guard(record("collab/OHJOOHEE/task", second, "f".repeat(40))).status, 0);
  assert.notEqual(f.guard("invalid input\n").status, 0);
});

test("hook setup installs a working guard and refuses custom hooks", (t) => {
  const f = fixture(t);
  copyTeamTools(f.repository);
  f.git(["config", "core.hooksPath", "custom-hooks"], f.repository);
  const setup = () => run(process.execPath, [setupScript, "OHJOOHEE"], f.repository, f.env);
  assert.notEqual(setup().status, 0);
  assert.equal(f.git(["config", "core.hooksPath"], f.repository), "custom-hooks");
  assert.equal(run("git", ["config", "--get", "team.githubUser"], f.repository, f.env).status, 1);
  f.git(["config", "--unset", "core.hooksPath"], f.repository);
  const result = setup();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(f.git(["config", "core.hooksPath"], f.repository), ".githooks");
  assert.equal(f.git(["config", "--get", "team.githubUser"], f.repository), "OHJOOHEE");
  assert.equal(setup().status, 0);
  // Exercise Git's actual hook integration, not only a direct script call.
  const sharedPush = run("git", ["push", "origin", "HEAD:refs/heads/develop"], f.repository, f.env);
  // No new commit means Git has no ref update and therefore no hook input.
  assert.equal(sharedPush.status, 0, sharedPush.stderr);
  writeFileSync(path.join(f.repository, "new-change.txt"), "guarded\n");
  f.git(["add", "new-change.txt"], f.repository);
  f.git(["commit", "-m", "guarded"], f.repository);
  const rejected = run("git", ["push", "origin", "develop"], f.repository, f.env);
  assert.notEqual(rejected.status, 0);
  assert.match(rejected.stderr, /use a pull request/);
  assert.equal(f.git(["rev-parse", "refs/heads/develop"], f.remote), f.base);
});

function copyTeamTools(directory) {
  mkdirSync(path.join(directory, ".githooks"));
  mkdirSync(path.join(directory, "scripts"));
  for (const file of [".githooks/pre-push", "scripts/team-push-guard.mjs", "scripts/team-setup.mjs",
    "scripts/team-worktree.mjs", "scripts/team-branches.mjs"]) {
    copyFileSync(path.join(project, file), path.join(directory, file));
  }
}

test("canonical team logins are unique and task limits agree across tools", (t) => {
  const f = fixture(t);
  assert.equal(new Set(members.map(member => member.toLowerCase())).size, members.length);
  for (const member of members) {
    const branch = `collab/${member}/${"a".repeat(64)}`;
    assert.equal(taskBranchOwner(branch), member);
    assert.equal(f.guard(record(branch, f.base)).status, 0);
    assert.notEqual(f.guard(record(branch + "a", f.base)).status, 0);
  }
  assert.notEqual(f.create("kimmyqwer", "a".repeat(65)).status, 0);
  assert.match(f.create("unknown-member", "task").stderr, /team-branches.mjs/);
  f.git(["config", "team.githubUser", "unknown-member"], f.repository);
  assert.match(f.guard(record("collab/kimmyqwer/task", f.base)).stderr, /승인 명단/);
});

test("kimmyqwer creates a worktree, enables hooks and pushes only their task to a local remote", (t) => {
  const f = fixture(t);
  copyTeamTools(f.repository);
  f.git(["add", ".githooks", "scripts"], f.repository);
  f.git(["commit", "-m", "add collaboration tools"], f.repository);
  f.git(["push", "origin", "develop"], f.repository);
  const work = created(f.create("KIMMYQWER", "first-task"));
  assert.equal(work.branch, "collab/kimmyqwer/first-task");
  const setup = run(process.execPath, ["scripts/team-setup.mjs", "kimmyqwer"], work.path, f.env);
  assert.equal(setup.status, 0, setup.stderr);
  assert.equal(f.git(["config", "--get", "team.githubUser"], work.path), "kimmyqwer");
  writeFileSync(path.join(work.path, "task.txt"), "synthetic change\n");
  f.git(["add", "task.txt"], work.path);
  f.git(["commit", "-m", "synthetic task"], work.path);
  const sha = f.git(["rev-parse", "HEAD"], work.path);
  f.git(["push", "-u", "origin", work.branch], work.path);
  assert.equal(f.git(["rev-parse", "refs/heads/" + work.branch], f.remote), sha);
  const other = "collab/OHJOOHEE/other";
  f.git(["branch", other], work.path);
  const blocked = run("git", ["push", "origin", other], work.path, f.env);
  assert.notEqual(blocked.status, 0);
  assert.match(blocked.stderr, /another team member/);
  assert.equal(f.git(["for-each-ref", "refs/heads/" + other], f.remote), "");
});

test("an existing personal commit survives the membership update and a normal push", (t) => {
  const f = fixture(t);
  const branch = "collab/kimmyqwer/resume-task";
  const personal = path.join(f.directory, "personal");
  f.git(["clone", f.remote, personal]);
  f.git(["switch", "-c", branch], personal);
  writeFileSync(path.join(personal, "draft.txt"), "local draft\n");
  f.git(["add", "draft.txt"], personal);
  f.git(["commit", "-m", "personal draft"], personal);
  const original = f.git(["rev-parse", "HEAD"], personal);

  copyTeamTools(f.repository);
  f.git(["add", ".githooks", "scripts"], f.repository);
  f.git(["commit", "-m", "update allowed accounts"], f.repository);
  const updated = f.git(["rev-parse", "HEAD"], f.repository);
  f.git(["push", "origin", "develop"], f.repository);
  f.git(["fetch", "origin", "develop"], personal);
  f.git(["merge", "--no-edit", "origin/develop"], personal);
  const setup = run(process.execPath, ["scripts/team-setup.mjs", "kimmyqwer"], personal, f.env);
  assert.equal(setup.status, 0, setup.stderr);
  f.git(["push", "-u", "origin", branch], personal);
  for (const parent of [original, updated]) {
    f.git(["merge-base", "--is-ancestor", parent, "refs/heads/" + branch], f.remote);
  }
  assert.equal(f.git(["show", branch + ":draft.txt"], f.remote), "local draft");
  assert.equal(f.git(["rev-parse", "develop"], f.remote), updated);
});
