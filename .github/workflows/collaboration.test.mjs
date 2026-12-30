import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { members } from "../../scripts/team-branches.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const workflow = readFileSync(new URL("./collaboration.yml", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const baseChangeWorkflow = readFileSync(new URL("./pr-base-change.yml", import.meta.url), "utf8");
const blocks = [...workflow.matchAll(/node --input-type=module <<'NODE'\n([\s\S]*?)\n\s+NODE/g)]
  .map((match) => match[1].split("\n").map((line) => line.replace(/^ {10}/, "")).join("\n"));

test("early development keeps full validation explicit and release checks available", () => {
  assert.doesNotMatch(workflow, /^  pull_request:/m);
  assert.match(workflow, /^  workflow_dispatch:/m);
  assert.match(workflow, /^  workflow_call:/m);
  assert.doesNotMatch(baseChangeWorkflow, /^  pull_request:/m);
  assert.match(baseChangeWorkflow, /^  workflow_dispatch:/m);
  assert.match(baseChangeWorkflow, /force_full: true/);
  assert.doesNotMatch(baseChangeWorkflow, /concurrency:/);
  assert.doesNotMatch(workflow, /^  collaboration-check:/m);
  const evidence = workflow.split("\n  record-validation:\n")[1];
  assert.ok(evidence, "automated validation evidence job is missing");
  assert.match(evidence, /needs: \[plan, core, browser-demo, browser-auth, education-postgres-check, presentation\]/);
  assert.match(evidence, /run: node scripts\/delivery-evidence\.mjs record/);
});

test("the restoration rules keep PRs without requesting or requiring co-owner review", () => {
  assert.equal(existsSync(join(root, ".github", "CODEOWNERS")), false);
  const config = JSON.parse(readFileSync(join(root, "config", "github-team-ruleset.json"), "utf8"));
  const pullRequest = config.rules.find(rule => rule.type === "pull_request");
  assert.ok(pullRequest, "pull request rule must remain in the restoration template");
  const review = pullRequest.parameters ?? {};
  assert.equal(review.required_approving_review_count ?? 0, 0);
  assert.equal(review.require_code_owner_review ?? false, false);
  assert.equal(review.require_last_push_approval ?? false, false);
  assert.equal(review.required_review_thread_resolution ?? false, false);
  assert.ok(!JSON.stringify(config).includes("collaboration-check"));
});

test("core type-checks once and runs the same protected build as a standalone check", () => {
  const core = workflow.split("\n  core:\n")[1].split("\n  browser-demo:\n")[0];
  const commands = [...core.matchAll(/^        run: (.+)$/gm)].map((match) => match[1]);
  const { scripts } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const typecheck = "npm run typecheck";
  const build = "node scripts/cloudflare-build.mjs --check";

  assert.deepEqual(scripts["cloudflare:check"].split(" && "), [typecheck, build]);
  assert.equal(commands.filter((command) => command === typecheck).length, 1);
  assert.equal(commands.filter((command) => command === build).length, 1);
  assert.ok(commands.indexOf(typecheck) < commands.indexOf(build));
  assert.ok(!commands.includes("npm run cloudflare:check"));
});

test("PR routes accept shared integration and reject wrong ownership, base and task names", () => {
  const directory = mkdtempSync(join(tmpdir(), "team-pr-route-"));
  try {
    const event = join(directory, "event.json");
    const cases = [
      ...members.map((member) => [`collab/${member}/education`, "develop", true, true]),
      ["collab/kimmyqwer/first-task", "develop", true, true],
      ["collab/kimmyqwer/first-task", "develop", false, false],
      ["collab/kimmyqwer/first-task", "release/production", true, false],
      ["kimmyqwer", "develop", true, false],
      ["collab/wwemy28-dev/issue-3", "develop", true, true],
      ["collab/wngk1149-spec/team-collaboration-guards", "develop", true, true],
      ["collab/ohjoohee/a", "develop", true, true],
      ["codex/team-collaboration-guards", "develop", true, false],
      ["develop", "release/production", true, true],
      ["release/production", "main", true, true],
      ["collab/OHJOOHEE/education", "main", true, false],
      ["develop", "main", true, false],
      ["collab/stranger/task", "develop", true, false],
      ["collab/OHJOOHEE/task", "develop", false, false],
      ["release/production", "develop", true, false],
      ["collab/OHJOOHEE/Task", "develop", true, false],
      ["collab/OHJOOHEE/task.part", "develop", true, false],
      ["collab/OHJOOHEE/task/part", "develop", true, false],
      ["collab/OHJOOHEE/task--part", "develop", true, false],
      [`collab/OHJOOHEE/${"a".repeat(64)}`, "develop", true, true],
      [`collab/OHJOOHEE/${"a".repeat(65)}`, "develop", true, false],
    ];
    for (const [head, base, sameRepository, expected] of cases) {
      writeFileSync(event, JSON.stringify({
        repository: { full_name: "owner/repo" },
        pull_request: {
          head: { ref: head, repo: { full_name: sameRepository ? "owner/repo" : "other/repo" } },
          base: { ref: base },
        },
      }));
      const result = spawnSync(process.execPath, ["--input-type=module", "-"], {
        cwd: root,
        input: blocks[0],
        encoding: "utf8",
        env: { ...process.env, GITHUB_EVENT_PATH: event, GITHUB_EVENT_NAME: "pull_request" },
      });
      assert.ifError(result.error);
      assert.equal(result.status === 0, expected, `${head} -> ${base}: ${result.stderr}`);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("Chromium selection writes one actual newline to the GitHub environment file", () => {
  const directory = mkdtempSync(join(tmpdir(), "team-browser-env-"));
  try {
    const environmentFile = join(directory, "env");
    const result = spawnSync(process.execPath, ["--input-type=module", "-"], {
      cwd: root,
      input: blocks[1],
      encoding: "utf8",
      env: { ...process.env, GITHUB_ENV: environmentFile },
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    const output = readFileSync(environmentFile, "utf8");
    assert.match(output, /^CHROMIUM_PATH=.+\n$/);
    assert.equal(output.split("\n").length, 2);
    assert.equal(output.includes("\\n"), false);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

for (const fixture of [
  { name: "Document", start: "Start an isolated synthetic-document PostgreSQL 17 database", verify: "Document ACL, immutable-version and independent-session race checks", cleanup: "Remove only this job's document test container", container: "hwasun-document-pg", label: "actual-document-editor", env: "HWASUN_DOCUMENT_PG_TEST", file: "document-cloud-postgres.test.mjs", tmpfs: "/var/lib/postgresql/data:rw,noexec,nosuid,size=256m" },
  { name: "People", start: "Start an isolated people-directory PostgreSQL 17 database", verify: "People directory ACL, profile revision and import race checks", cleanup: "Remove only this job's people-directory test container", container: "hwasun-people-pg", label: "people-profiles-and-import", env: "HWASUN_PEOPLE_PG_TEST", file: "people-directory-postgres.test.mjs", tmpfs: "/var/lib/postgresql/data:rw,noexec,nosuid,nodev,size=256m" },
  { name: "Account access", start: "Start an isolated account-access PostgreSQL 17 database", verify: "Account access ACL, approval, category and revocation race checks", cleanup: "Remove only this job's account-access test container", container: "hwasun-account-access-pg", label: "account-link-and-scoped-access", env: "HWASUN_ACCOUNT_ACCESS_PG_TEST", file: "account-access-postgres.test.mjs", tmpfs: "/var/lib/postgresql/data:rw,noexec,nosuid,nodev,size=256m" },
  { name: "People lifecycle", start: "Start an isolated people-lifecycle PostgreSQL 17 database", verify: "People lifecycle ACL, delete restore and independent-session race checks", cleanup: "Remove only this job's people-lifecycle test container", container: "hwasun-lifecycle-pg", label: "account-link-and-scoped-access", env: "HWASUN_LIFECYCLE_PG_TEST", file: "people-lifecycle-postgres.test.mjs", tmpfs: "/var/lib/postgresql/data:rw,noexec,nosuid,nodev,size=256m" },
  { name: "Smart inventory", start: "Start an isolated smart-inventory PostgreSQL 17 database", verify: "Smart inventory ACL, intake replay and independent-session stock race checks", cleanup: "Remove only this job's smart-inventory test container", container: "hwasun-inventory-pg", label: "smart-inventory-qr", env: "HWASUN_INVENTORY_PG_TEST", file: "smart-inventory-postgres.test.mjs", tmpfs: "/var/lib/postgresql/data:rw,noexec,nosuid,nodev,size=256m" },

  { name: "Operator appointments", start: "Start an isolated operator-appointments PostgreSQL 17 database", verify: "Operator appointment authority, last-manager and independent-session race checks", cleanup: "Remove only this job's operator-appointments test container", container: "hwasun-operator-access-pg", label: "operator-appointments", env: "HWASUN_OPERATOR_ACCESS_PG_TEST", file: "operator-access-postgres.test.mjs", tmpfs: "/var/lib/postgresql/data:rw,noexec,nosuid,nodev,size=256m" },
]) test(`${fixture.name} PostgreSQL lifecycle keeps its database isolated and cleanup confined to its task`, () => {
  const steps = new Map([...workflow.matchAll(/^      - name: (.+)\n([\s\S]*?)(?=^      - |^  [a-z][a-z0-9-]*:|$(?![\s\S]))/gm)]
    .map((match) => [match[1], match[2]]));
  const start = steps.get(fixture.start);
  const verify = steps.get(fixture.verify);
  const cleanup = steps.get(fixture.cleanup);
  assert.ok(start && verify && cleanup, `All ${fixture.name} PostgreSQL lifecycle steps must exist`);
  assert.match(cleanup, /if: always\(\)/);
  assert.ok(verify.includes(`${fixture.env}: "1"`));
  assert.doesNotMatch(verify, /DRAFT/);
  assert.ok(verify.includes(`run: node --test tests/${fixture.file}`));
  assert.match(workflow, /HWASUN_EDUCATION_PG_TEST: "1"[\s\S]*run: node --test tests\/education-cloud-postgres\.test\.mjs/);
  const script = (step) => step.split("        run: |\n")[1].split("\n").map((line) => line.replace(/^ {10}/, "")).join("\n");
  const directory = mkdtempSync(join(tmpdir(), "team-document-pg-"));
  try {
    const log = join(directory, "docker.jsonl");
    const docker = join(directory, "docker");
    writeFileSync(docker, `#!${process.execPath}
import { appendFileSync } from 'node:fs';
const args = process.argv.slice(2);
appendFileSync(process.env.TEST_DOCKER_LOG, JSON.stringify(args) + '\\n');
if (args[0] !== '--host=unix:///var/run/docker.sock') process.exit(2);
if (args[1] === 'inspect') console.log(process.env.TEST_CONTAINER_LABEL);
if (args[1] === 'exec' && process.env.TEST_PG_READY === '0') process.exit(1);
`);
    chmodSync(docker, 0o755);
    writeFileSync(join(directory, "sleep"), "#!/bin/sh\nexit 0\n");
    chmodSync(join(directory, "sleep"), 0o755);
    const env = { ...process.env, PATH: `${directory}:${process.env.PATH}`, TEST_DOCKER_LOG: log, TEST_CONTAINER_LABEL: fixture.label };
    const execute = (step, overrides = {}) => {
      const result = spawnSync("bash", ["-e", "-o", "pipefail", "-c", script(step)], { cwd: root, env: { ...env, ...overrides }, encoding: "utf8" });
      assert.ifError(result.error);
      return result;
    };
    assert.equal(execute(start).status, 0);
    let calls = readFileSync(log, "utf8").trim().split("\n").map(JSON.parse);
    const run = calls.find((args) => args[1] === "run");
    assert.equal(run[run.indexOf("--name") + 1], fixture.container);
    assert.equal(run[run.indexOf("--label") + 1], `hwasun.task=${fixture.label}`);
    assert.equal(run[run.indexOf("--network") + 1], "none");
    assert.equal(run[run.indexOf("--tmpfs") + 1], fixture.tmpfs);
    assert.ok(run.includes("POSTGRES_HOST_AUTH_METHOD=trust"));
    assert.ok(run.includes("postgres:17-bookworm@sha256:665dc7b37ac52a17e298511414c21d23ffa4e6a6ef6225b3e5d59c7afb35e994"));
    assert.ok(!run.some((arg) => /^(--publish|--publish-all|--privileged|--volume|-p$|-P$|-v$)/.test(arg)));
    assert.equal(execute(cleanup, { TEST_CONTAINER_LABEL: "another-task" }).status, 0);
    calls = readFileSync(log, "utf8").trim().split("\n").map(JSON.parse);
    assert.ok(!calls.some((args) => args[1] === "rm"), "A different task's container must survive cleanup");
    assert.equal(execute(cleanup).status, 0);
    calls = readFileSync(log, "utf8").trim().split("\n").map(JSON.parse);
    assert.deepEqual(calls.filter((args) => args[1] === "rm"), [["--host=unix:///var/run/docker.sock", "rm", "--force", fixture.container]]);
    assert.equal(execute(start, { TEST_PG_READY: "0" }).status, 1, "An unready database must fail the step");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
