import { expect, test } from "@playwright/test";
import { db } from "../staff-workflow-db-fixture";
import { connect, node, seedMap, step } from "./staff-workflow-map-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

test("authors a nested workflow with stages, stage DOTs and direct DOTs in the chart", async ({page}) => {
  test.setTimeout(120_000);
  try {
    const { extra } = await seedMap();
    const map = await connect(page, "staff", workflowSqlService());
    await map.getByRole("tab",{name:"조직도",exact:true}).click();
    const board = map.getByRole("tabpanel");
    const tools = board.getByRole("region",{name:"업무지도 편집"});
    await node(map,extra).press("Enter");
    await tools.getByRole("button",{name:"하위 띠업무 추가",exact:true}).click();
    await expect(tools.getByLabel("연결할 진행 단계")).toHaveValue(step);
    await tools.getByLabel("연결할 진행 단계").selectOption("run");
    const title = "정산 검토 하위 띠업무";
    await tools.getByLabel("띠업무 이름",{exact:true}).fill(title);

    // A failed link can be retried without creating a duplicate workflow.
    await page.route("**/portal_staff_workflow_flow_command_v1", route => route.fulfill({
      status:503, json:{message:"temporary_error"},
    }),{times:1});
    await tools.getByRole("button",{name:"띠업무 저장"}).click();
    await expect(tools.getByRole("alert")).toContainText("띠업무는 저장되었습니다.");
    await tools.getByRole("button",{name:"단계 연결 다시 시도"}).click();
    const child = board.getByRole("button",{name:"띠업무 · " + title,exact:true});
    await expect(child).toHaveCount(1);
    await expect(child).toHaveAttribute("aria-pressed","true");
    const id = (await child.getAttribute("data-node-id"))!;
    const link = board.locator('path.work-map-line[data-link-kind="recorded"][data-parent-id="duty:' + extra + '/stage:run"][data-child-id="' + id + '"]');
    await expect(link).toHaveCount(1);

    await tools.getByRole("button",{name:"진행 단계 추가",exact:true}).click();
    await tools.getByLabel("단계 제목",{exact:true}).fill("서류 검수");
    await tools.getByRole("button",{name:"단계 저장",exact:true}).click();
    const stage = board.locator('[data-node-kind="stage"][data-title="서류 검수"]');
    await expect(stage).toHaveAttribute("aria-pressed","true");
    await tools.getByRole("button",{name:"DOT 추가",exact:true}).click();
    await tools.getByLabel("점 업무명",{exact:true}).fill("서명 확인");
    await tools.getByRole("button",{name:"점 업무 저장",exact:true}).click();
    const stageDot = board.locator('[data-node-kind="dot"][data-title="서명 확인"]');
    await expect(stageDot).toHaveAttribute("aria-pressed","true");
    expect(await stageDot.getAttribute("data-node-id")).toContain((await stage.getAttribute("data-node-id")) + "/dot:");

    await child.press("Enter");
    await tools.getByRole("button",{name:"하위 DOT 추가",exact:true}).click();
    await tools.getByLabel("하위 DOT 이름").fill("직접 추가한 DOT");
    await tools.getByRole("button",{name:"하위 업무 저장"}).click();
    const dot = board.locator('button[data-node-id="' + id + '/child:0"]');
    await expect(dot).toHaveAttribute("data-node-kind","dot");
    await expect(dot).toHaveAttribute("aria-pressed","true");
    await expect(dot).toBeFocused();
    const edge = board.locator('path.work-map-line[data-parent-id="' + id + '"][data-child-id="' + id + '/child:0"]');
    await expect(edge).toHaveCount(1);
    await page.reload();
    await expect(link).toHaveCount(1);
    await expect(stageDot).toHaveCount(1);
    await expect(dot).toHaveAttribute("aria-pressed","true");
    await map.getByRole("tab",{name:"화이트보드",exact:true}).click();
    await dot.press("F2");
    const name = map.getByRole("textbox",{name:"새 업무 이름"});
    await name.fill("확인된 DOT 업무");
    await name.press("Enter");
    await expect(dot).toHaveAttribute("data-title","확인된 DOT 업무");
  } finally { await db.close(); }
});
