import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { dutyDateAdd } from "../../src/staff-duty-progress";
import { scenario, seedCase, seedStep, type Case } from "./staff-workflow-fixture";

const rows = 240;
const widths = [1149, 1149, 360];

function workload(client: number): Case[] {
  const today = seoulToday();
  return Array.from({ length: rows }, (_, i) => {
    const id = "98000000-0000-4000-8000-" + String(client * rows + i + 1).padStart(12, "0");
    return {
      ...seedCase(false), id, dutyId: id,
      title: `합성부하 ${client}반 ${i + 1}차 교육운영계획 및 연간 신청 내역 검토`,
      dueOn: dutyDateAdd(today, (i + 1) % 28 - 16),
      steps: [
        { ...seedStep, key: "prepare", status: "active", subtasks: [
          { key: "first", title: "신청서 대조", done: false, important: false },
          { key: "second", title: "결과 확인", done: false, important: false },
        ] },
        { ...seedStep, key: "last", title: "제출" },
      ],
    };
  });
}

// Independent browser contexts and synthetic, per-context RPC handlers. This
// measures UI concurrency and recovery, not production database throughput.
test("합성 업무 240건씩 세 창 동시 검색·점 완료 및 한 창의 통신 중단 복구", async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  const origin = new URL(baseURL!);
  expect(["127.0.0.1", "localhost"]).toContain(origin.hostname);
  const contexts = await Promise.all(widths.map(width => browser.newContext({
    baseURL, viewport: { width, height: 909 }, serviceWorkers: "block",
  })));
  try {
    const clients = await Promise.all(contexts.map(async (context, client) => {
      // The fixture handles every data request. Never let a missed route out.
      await context.route("**/*", route => new URL(route.request().url()).origin === origin.origin
        ? route.continue() : route.abort("blockedbyclient"));
      await context.routeWebSocket(/^wss:/, socket => socket.close());
      const page = await context.newPage();
      const tasks = workload(client);
      const target = tasks[rows - 1];
      const { commands, cases } = await scenario(page, "staff", tasks);
      const attempts: string[] = [];
      await page.route("**/rest/v1/rpc/portal_staff_workflow_command_v1", async route => {
        const body = route.request().postDataJSON();
        expect(body.p_command.id).toBe(target.id);
        attempts.push(body.p_request_id);
        if (client === 0 && attempts.length === 1) return route.abort("internetdisconnected");
        return route.fallback();
      });
      const search = page.getByRole("region", { name: "캘린더 업무 검색", exact: true });
      const input = search.getByRole("searchbox", { name: "업무 검색", exact: true });
      const result = search.getByRole("button", { name: "업무 상세 보기 · " + target.title, exact: true });
      const drawer = page.getByRole("dialog", { name: target.title, exact: true });
      const toggle = drawer.getByRole("button", { name: "점 업무 완료 · 신청서 대조", exact: true });
      const restored = drawer.getByRole("button", { name: "점 업무 완료 취소 · 신청서 대조", exact: true });
      return { client, page, input, result, search, drawer, toggle, restored, attempts, commands, cases, target };
    }));
    // Start each phase together, so the slowest login does not determine overlap.
    const timings: Record<string, number[]> = {};
    async function measure(name: string, act: (client: typeof clients[number]) => Promise<void>) {
      timings[name] = await Promise.all(clients.map(async client => {
        const start = Date.now();
        await act(client);
        return Date.now() - start;
      }));
    }
    await measure("reload", async ({ page, input }) => {
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(input).toBeVisible();
    });
    await measure("search", async ({ input, search, target, result }) => {
      await input.fill("합성부하");
      await expect(search.getByRole("status")).toHaveText(`검색 ${rows}건 중 6건`);
      await input.fill(target.title);
      await expect(search.getByRole("status")).toHaveText("검색 1건");
      await expect(result).toBeEnabled();
    });
    await measure("drawer", async ({ result, toggle }) => {
      await result.press("Enter");
      await expect(toggle).toBeEnabled();
    });
    await measure("saveIncludingRecovery", async ({ client, toggle, drawer, restored, commands }) => {
      await toggle.press("Enter");
      if (client === 0) {
        const retry = drawer.getByRole("button", { name: "같은 요청 다시 보내기" });
        await expect(retry).toBeEnabled();
        await expect(toggle).toBeDisabled();
        expect(commands).toHaveLength(0);
        await retry.press("Enter");
      }
      await expect(restored).toBeEnabled();
    });
    for (const { client, commands, attempts, target, cases, page, drawer, result, input } of clients) {
      expect(attempts).toHaveLength(client === 0 ? 2 : 1);
      expect(new Set(attempts).size).toBe(1);
      expect(commands).toMatchObject([{ id: target.id, expectedRevision: 1 }]);
      expect([...cases.values()].filter(row => row.revision !== 1).map(row => row.id)).toEqual([target.id]);
      expect(cases.get(target.id)?.steps[0].subtasks?.map(dot => dot.done)).toEqual([true, false]);
      await page.keyboard.press("Escape");
      await expect(drawer).toHaveCount(0);
      await expect(result).toBeFocused();
      await expect(input).toHaveValue(target.title);
    }
    console.log("CALENDAR_CONCURRENT", JSON.stringify({ widths, rows, interruptedClient: 0, milliseconds: timings }));
  } finally {
    await Promise.all(contexts.map(context => context.close()));
  }
});
