#!/usr/bin/env node
// Local convenience guard only. --no-verify and uninstalled hooks bypass it;
// branch rules on GitHub must enforce shared-branch protection server-side.
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const members = ["wngk1149-spec", "ohjoohee", "wwemy28-dev"];
const zero = /^0+$/;
function fail(message) {
  console.error(`Push stopped: ${message}`);
  process.exitCode = 1;
}
const actorResult = spawnSync("git", ["config", "--get", "team.githubUser"], { encoding: "utf8" });
if (actorResult.error || ![0, 1].includes(actorResult.status)) {
  fail("Cannot read optional team.githubUser Git configuration");
} else {
  const actor = actorResult.stdout.trim().toLowerCase();
  if (actor && !members.includes(actor)) fail("team.githubUser must name an approved team member");
  for (const line of readFileSync(0, "utf8").split(/\r?\n/).filter(Boolean)) {
    const fields = line.trim().split(/\s+/);
    if (fields.length !== 4) { fail("Invalid Git pre-push input"); continue; }
    const [localRef, localSha, remoteRef, remoteSha] = fields;
    if (!/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(localSha) || !/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(remoteSha)) {
      fail("Invalid object ID in Git pre-push input"); continue;
    }
    if (!remoteRef.startsWith("refs/heads/")) {
      fail("Publish release tags through the reviewed release process"); continue;
    }
    const branch = remoteRef.slice("refs/heads/".length);
    if (/^(main|develop|release)(\/|$)/.test(branch)) {
      fail(`${branch} is shared; use a pull request instead of a direct push`); continue;
    }
    const owner = /^collab\/([^/]+)\/[a-z0-9]+(?:-[a-z0-9]+)*$/.exec(branch)?.[1]?.toLowerCase();
    if (!owner || !members.includes(owner)) {
      fail("Use collab/<approved-github-user>/<task-slug> branches"); continue;
    }
    if (actor && owner !== actor) {
      fail("The destination branch belongs to another team member"); continue;
    }
    if (zero.test(localSha)) { fail("Do not delete a teammate's remote branch from a local push"); continue; }
    if (localRef !== remoteRef) { fail("Local and remote task branch names must match"); continue; }
    if (!zero.test(remoteSha)) {
      const ancestor = spawnSync("git", ["merge-base", "--is-ancestor", remoteSha, localSha], { encoding: "utf8" });
      if (ancestor.error || ancestor.status !== 0)
        fail("Remote history is missing or would be overwritten; fetch and merge the latest branch, then retry");
    }
  }
}
