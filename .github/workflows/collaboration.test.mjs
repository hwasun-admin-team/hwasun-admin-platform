import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const root = fileURLToPath(new URL("../../", import.meta.url));
const workflow = readFileSync(new URL("./collaboration.yml", import.meta.url), "utf8");
const blocks = [...workflow.matchAll(/node --input-type=module <<'NODE'\n([\s\S]*?)\n\s+NODE/g)]
  .map((match) => match[1].split("\n").map((line) => line.replace(/^ {10}/, "")).join("\n"));

test("PR routes accept shared integration and reject wrong ownership, base and task names", () => {
  const directory = mkdtempSync(join(tmpdir(), "team-pr-route-"));
  try {
    const event = join(directory, "event.json");
    const cases = [
      ["collab/OHJOOHEE/education", "develop", true, true],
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
