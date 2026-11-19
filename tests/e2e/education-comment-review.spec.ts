import { test, expect } from "@playwright/test";
test("journal advances undated drafts in order and keeps scheduled future sessions locked", async ({
  page,
}) => {
  await page.goto("/", { waitUntil: "networkidle" });
  await page.evaluate(async () => {
    const { StructuredJournal } = await import(
      /* @vite-ignore */ String("/src/structured-journal.ts")
    );
    const { sourcePrograms } = await import(
      /* @vite-ignore */ String("/src/operations-model.ts")
    );
    const root = document.createElement("section");
    root.id = "structured-journal";
    document.body.replaceChildren(root);
    new StructuredJournal(() => ({
      key: "synthetic",
      preview: false,
      canManagePhotos: true,
      programs: [
        { id: "undated", data: { ...sourcePrograms()[0], sessionDates: [], notes:"학기 계획 강의 수: 5강" } },
        {
          id: "dated",
          data: {
            ...sourcePrograms()[0],
            sessionDates: ["2000-01-01", "2199-01-01"],
          },
        },
      ],
    })).mount(root);
  });
  await page.locator("#sj-program").selectOption("undated");
  await expect(page.locator('#sj-planned-count')).toHaveCount(0);
  expect(await page.locator('.sj-session-list').evaluate(el=>el.previousElementSibling?.classList.contains('sj-complete-actions'))).toBe(true);
  await expect(page.locator('[data-sj-open]')).toHaveCount(5);
  await expect(page.locator('[data-sj-open="0"]')).toHaveAttribute('aria-current','step');
  expect(await page.locator('.sj-complete-actions').evaluate(el=>Boolean(el.previousElementSibling?.classList.contains('sj-preview-viewport')))).toBe(true);
  await expect(page.getByLabel("2강 교육주제", { exact: true })).toBeDisabled();
  await page.getByLabel("1강 교육주제", { exact: true }).fill("합성 주제");
  await page
    .getByLabel("1강 교육 내용 및 특이사항", { exact: true })
    .fill("합성 내용");
  await page.locator('[data-sj-complete="1"]').click();
  await expect(page.getByLabel("2강 교육주제", { exact: true })).toBeEnabled();
  await page.getByLabel("2강 교육주제", { exact: true }).fill("합성 주제 2");
  await page
    .getByLabel("2강 교육 내용 및 특이사항", { exact: true })
    .fill("합성 내용 2");
  await page.locator('[data-sj-complete="2"]').click();
  await expect(page.getByLabel("3강 교육주제", { exact: true })).toBeEnabled();
  await page.locator("[data-sj-open=\"0\"]").click(); await page.getByLabel("1강 교육주제",{exact:true}).fill("수정한 합성 주제");await expect(page.getByLabel("2강 교육주제",{exact:true})).toBeDisabled();await page.locator("[data-sj-complete=\"1\"]").click();await expect(page.getByLabel("2강 교육주제",{exact:true})).toBeEnabled();
  await page.locator("#sj-program").selectOption("dated");
  await page.getByLabel("1강 교육주제", { exact: true }).fill("합성 주제");
  await page
    .getByLabel("1강 교육 내용 및 특이사항", { exact: true })
    .fill("합성 내용");
  await page.locator('[data-sj-complete="1"]').click();
  await expect(page.getByLabel("2강 교육주제", { exact: true })).toBeDisabled();
  await expect(page.locator('[data-sj-open="1"]')).toContainText("수업 예정");
  const png = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 1600;
    c.height = 1200;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "green";
    ctx.fillRect(0, 0, 1600, 1200);
    return c.toDataURL("image/png").split(",")[1];
  });
  await page
    .locator("[data-sj-photo-input]")
    .first()
    .setInputFiles({
      name: "synthetic.png",
      mimeType: "image/png",
      buffer: Buffer.from(png, "base64"),
    });
  await expect(page.locator(".sj-photos img").first()).toBeVisible();
  const image = await page
    .locator(".sj-photos img")
    .first()
    .evaluate(async (el: HTMLImageElement) => ({
      w: el.naturalWidth,
      h: el.naturalHeight,
      type: (await (await fetch(el.src)).blob()).type,
      fit: getComputedStyle(el).objectFit,
    }));
  expect(image).toEqual({ w: 960, h: 480, type: "image/jpeg", fit: "cover" });
});
test("supplement saves only exact matches and preserves unrelated person data", async ({
  page,
}) => {
  await page.goto("/", { waitUntil: "networkidle" });
  await page.evaluate(async () => {
    const { LearnerSupplementEditor } = await import(
      /* @vite-ignore */ String("/src/learner-supplement-editor.ts")
    );
    const { emptyPeopleData } = await import(
      /* @vite-ignore */ String("/src/people-model.ts")
    );
    const root = document.createElement("section");
    document.body.replaceChildren(root);
    const state: any = {
      phase: "ready",
      busy: false,
      mutationOutcome: "none",
      message: "",
      snapshot: {
        projectId: "synthetic-project",
        people: [
          {
            id: "00000000-0000-4000-8000-000000000001",
            kind: "learner",
            revision: 1,
            baseRevision: 1,
            data: {
              ...emptyPeopleData(),
              name: "합성 교육생",
              birthDate: "2000-01-01",
              phone: "SYNTHETIC PHONE",
              status: "inactive",
            },
          },
        ],
        fields: [],
      },
    };
    let editor: any;
    const paint = () => {
      root.innerHTML = editor.view();
      editor.bind(root);
    };
    editor = new LearnerSupplementEditor(
      {
        state: () => state,
        execute: async (cmd: any) => {
          if (cmd.type === "saveField")
            state.snapshot.fields.push({
              id: cmd.id,
              revision: 1,
              data: cmd.data,
            });
          else {
            state.snapshot.people[0].data = cmd.data;
            state.snapshot.people[0].revision++;
          }
          state.mutationOutcome = "saved";
          paint();
          return true;
        },
        subscribe: () => () => {},
        refresh: async () => true,
      },
      () => true,
      () => false,
      paint,
    );
    (window as any).supplementState = state;
    paint();
  });
  await page.locator("summary").click();
  await page
    .locator("#pw-supplement-text")
    .fill(
      "합성 교육생\t여\t2000-01-01\t지체, 청각\t중증\n불일치 합성\t남\t2001-01-01\t청각\t경증",
    );
  await page.locator("#pw-supplement-check").click();
  await expect(
    page.getByText("일치 1명 / 확인 필요 1명", { exact: true }),
  ).toBeVisible();
  await page.locator("#pw-supplement-save").click();
  await expect(page.getByRole("status")).toContainText(
    "1명 보완 저장을 서버에서 확인",
  );
  const data = await page.evaluate(
    () => (window as any).supplementState.snapshot.people[0].data,
  );
  expect(data.phone).toBe("SYNTHETIC PHONE");
  expect(data.status).toBe("inactive");
  expect(Object.values(data.extraValues)).toEqual(["지체, 청각", "중증"]);
});

test("enrollment choices follow classroom order and show matching colors", async ({
  page,
}) => {
  await page.goto("/?view=education-enrollments", { waitUntil: "networkidle" });
  const cell = page.locator(".ed-room-grid tbody tr").first();
  await expect(page.locator(".ed-room-grid thead tr").first().locator("th[colspan]")).toHaveCount(5);
  await expect(page.locator(".ed-room-heading")).toHaveCount(15);
  const grid = page.locator(".ed-room-grid");
  const layout = await grid.evaluate(el => ({
    wide: matchMedia("(min-width: 1200px)").matches,
    width: el.clientWidth,
    table: el.querySelector("table")!.getBoundingClientRect().width,
    overflowX: getComputedStyle(el).overflowX,
    clippedTitle: Array.from(el.querySelectorAll("button strong")).some(title => title.scrollWidth > title.clientWidth + 1),
  }));
  if (layout.wide) {
    expect(layout.table).toBeLessThanOrEqual(layout.width + 2);
  } else {
    expect(layout.table).toBeGreaterThan(layout.width);
    expect(["auto", "scroll"]).toContain(layout.overflowX);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const lastRoom = grid.locator(".ed-room-heading").last();
    await lastRoom.scrollIntoViewIfNeeded();
    await expect(lastRoom).toBeInViewport({ ratio: 0.99 });
    expect(await grid.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
  }
  expect(layout.clippedTitle).toBe(false);
  const course=page.locator('.ed-course-cell button').first();
  const dimensions=await course.evaluate(el=>({button:el.getBoundingClientRect().height,cell:el.parentElement!.getBoundingClientRect().height,wordBreak:getComputedStyle(el.querySelector('strong')!).wordBreak,overflowWrap:getComputedStyle(el.querySelector('strong')!).overflowWrap}));
  expect(Math.abs(dimensions.button-dimensions.cell)).toBeLessThanOrEqual(2);
  expect(dimensions.wordBreak).toBe('keep-all');expect(dimensions.overflowWrap).toBe('normal');
  const firstColumn=await page.locator(".ed-room-grid tbody tr").evaluateAll(rows=>rows.slice(0,2).map(row=>row.querySelector("td")!.getBoundingClientRect().x));
  expect(firstColumn[0]).toBeCloseTo(firstColumn[1],0);
  await expect(cell.getByRole("checkbox").first()).toContainText("컴퓨터");
  await expect(cell.getByRole("checkbox").nth(1)).toContainText("바리");
  await expect(cell.getByRole("checkbox").nth(2)).toContainText("자조");
  const colors = await cell
    .getByRole("checkbox")
    .evaluateAll((els) =>
      els.slice(0,3).map((el) => getComputedStyle(el).backgroundColor),
    );
  expect(colors).toEqual([
    "rgb(247, 223, 221)",
    "rgb(220, 240, 248)",
    "rgb(255, 240, 188)",
  ]);
  await expect(cell.getByRole("checkbox").first()).toHaveAttribute("aria-label",/강의실1/);
  await cell.getByRole("checkbox").first().click();
  await expect(cell.getByRole("checkbox").first()).toHaveAttribute(
    "aria-checked",
    "true",
  );
});
test("attendance empty cells, separate legend and landscape kiosk fit", async ({
  page,
}) => {
  await page.goto("/?view=education-attendance", { waitUntil: "networkidle" });
  const select = page.locator("[data-ap-mark]").first();
  await expect(select.locator("option:checked")).toHaveText("");
  await expect(page.locator(".ap-legend-items span")).toHaveCount(3);
  await select.selectOption("absent");
  await expect(select.locator("..").locator(".ap-print-mark")).toHaveText("/");
  await page.getByRole("button", { name: "기관 입·퇴실", exact: true }).click();
  await page.locator("#ap-tablet").click();
  const banner = page.locator(".ap-welcome-banner");
  const mascot = banner.locator(".ap-entry-turtle");
  await expect(banner).toBeVisible();
  await expect(mascot).toBeVisible();
  await expect(mascot).toBeVisible();
  await expect.poll(() => mascot.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
  const b = await banner.boundingBox();
  expect(b!.height).toBeLessThanOrEqual(221);
  const mascotBox = await mascot.boundingBox();
  expect(mascotBox!.x).toBeGreaterThanOrEqual(b!.x);
  expect(mascotBox!.y).toBeGreaterThanOrEqual(b!.y);
  expect(mascotBox!.x + mascotBox!.width).toBeLessThanOrEqual(b!.x + b!.width);
  expect(mascotBox!.y + mascotBox!.height).toBeLessThanOrEqual(b!.y + b!.height);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
  ).toBe(false);
  const camera = await page.locator(".ap-camera").boundingBox();
  expect(camera!.y + camera!.height).toBeLessThan(1000);
});

test("compact filters and consistent course names across education screens",async({page})=>{
 await page.setViewportSize({width:1304,height:883});
 await page.goto('/?view=timetable',{waitUntil:'networkidle'});
 const year=await page.locator('#oe-year').boundingBox(),search=await page.locator('#oe-search').boundingBox();expect(year!.width).toBeLessThan(120);expect(search!.width).toBeGreaterThan(230);
 await page.locator('#oe-room').selectOption('강의실 1');const font=await page.locator('.oe-room-timetable .oe-subject-line').first().evaluate(el=>parseFloat(getComputedStyle(el).fontSize));expect(font).toBeCloseTo(16*96/72,1);
 for(const route of ['curriculum','education-enrollments','education-journal','education-attendance']){await page.goto('/?view='+route,{waitUntil:'networkidle'});const titles=await page.locator('.oe-program-table tbody th,.ed-course-cell strong,#sj-program option,#ap-program option').allTextContents();expect(titles.length).toBeGreaterThan(0);expect(titles.join(' ')).not.toMatch(/\((오전|오후|5교시)\)/);}
});

 test('journal print controls require current administrator permission and stay above course filters',async({page})=>{
 await page.goto('/',{waitUntil:'networkidle'});
 await page.evaluate(async()=>{
 const {StructuredJournal}=await import(/* @vite-ignore */ String('/src/structured-journal.ts'));
 const {sourcePrograms}=await import(/* @vite-ignore */ String('/src/operations-model.ts'));
 const root=document.createElement('section');root.id='structured-journal';document.body.replaceChildren(root);
 const state={key:'synthetic-print',preview:false,canManagePhotos:false,canPrint:false,programs:[{id:'synthetic',data:sourcePrograms()[0]}]};
 const journal=new StructuredJournal(()=>({...state}));journal.mount(root);
 Object.assign(window,{journalPrintTest:{state,journal}});
 });
 await expect(page.locator('[data-sj-print]')).toHaveCount(0);
 await page.evaluate(()=>{const t=(window as any).journalPrintTest;t.state.canPrint=true;t.journal.refreshContext();});
 await expect(page.locator('[data-sj-print]')).toHaveCount(3);
 expect(await page.locator('.sj-screen').evaluate(el=>el.firstElementChild?.classList.contains('sj-print-actions'))).toBe(true);
 await page.evaluate(()=>{const t=(window as any).journalPrintTest;t.state.canPrint=false;});
 // The getter above closes over state; revoke its live flag before clicking a stale control.
 await page.evaluate(()=>{const t=(window as any).journalPrintTest;t.state.canPrint=false;(window as any).print=()=>{throw Error('Unauthorized print');};(document.querySelector('[data-sj-print]') as HTMLButtonElement).click();});
 await expect(page.locator('[data-sj-print]')).toHaveCount(0);
 });
test('administrator semester plan populates journal sessions without a journal count input',async({page})=>{
 await page.goto('/',{waitUntil:'networkidle'});
 await page.evaluate(async()=>{
 const {EducationOperationsWorkspace}=await import(/* @vite-ignore */ String('/src/operations-education.ts'));
 const {StructuredJournal}=await import(/* @vite-ignore */ String('/src/structured-journal.ts'));
 const {sourcePrograms}=await import(/* @vite-ignore */ String('/src/operations-model.ts'));
 const actor='11000000-0000-4000-8000-000000000001',id='21000000-0000-4000-8000-000000000001';
 const record={id,revision:1,updatedAt:'2026-11-01T00:00:00Z',updatedBy:actor,data:{...sourcePrograms()[0],sessionDates:[],scheduleMode:'weekly',notes:'편성 메모 보존',instructorName:''}};
 const snapshot={contractVersion:'operations-ledger-1',projectId:actor,role:'operator',programs:[record],learners:[],enrollments:[],items:[],purchases:[],movements:[]};
 const port={state:()=>({phase:'ready',snapshot,busy:false,message:''}),subscribe:()=>()=>{},refresh:async()=>true,execute:async(command:any)=>{record.data=command.data;record.revision++;return true;}};
 const root=document.createElement('section');document.body.replaceChildren(root);let admin=true;
 const workspace=new EducationOperationsWorkspace(port as any,{canManagePlan:()=>admin});workspace.mount(root,'교육과정');
 Object.assign(window,{semesterPlanTest:{openJournal:()=>{workspace.leave();const host=document.createElement('section');host.id='structured-journal';document.body.replaceChildren(host);new StructuredJournal(()=>({key:'synthetic-plan',preview:false,programs:[record],canManagePhotos:false})).mount(host);},makeNonAdmin:()=>{admin=false;workspace.refreshPermissions();}}});
 });
 await page.locator('[data-oe-edit="program"]').click();
 await page.locator('[name="plannedSessionCount"]').fill('14');
 await page.getByRole('button',{name:'수정 저장',exact:true}).click();
 await page.evaluate(()=>(window as any).semesterPlanTest.makeNonAdmin());
 await page.locator('[data-oe-edit="program"]').click();
 await expect(page.locator('[name="plannedSessionCount"]')).toHaveAttribute('readonly','');
 await page.evaluate(()=>{const input=document.querySelector<HTMLInputElement>('[name="plannedSessionCount"]')!;input.value='30';input.dispatchEvent(new Event('input',{bubbles:true}));});
 await page.getByRole('button',{name:'수정 저장',exact:true}).click();
 await page.evaluate(()=>(window as any).semesterPlanTest.openJournal());
 await expect(page.locator('[data-sj-open]')).toHaveCount(14);
 await expect(page.locator('#sj-planned-count')).toHaveCount(0);
 expect(await page.locator('.sj-session-list').evaluate(el=>el.previousElementSibling?.classList.contains('sj-complete-actions'))).toBe(true);
 await expect(page.locator('.sj-current-status')).toContainText('1강');
});
