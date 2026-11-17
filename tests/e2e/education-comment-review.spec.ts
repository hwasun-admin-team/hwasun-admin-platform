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
        { id: "undated", data: { ...sourcePrograms()[0], sessionDates: [] } },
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
  const cell = page.locator(".ed-course-cell").first();
  await expect(cell.getByRole("checkbox").first()).toContainText("컴퓨터");
  await expect(cell.getByRole("checkbox").nth(1)).toContainText("바리");
  await expect(cell.getByRole("checkbox").nth(2)).toContainText("자조");
  const colors = await cell
    .getByRole("checkbox")
    .evaluateAll((els) =>
      els.map((el) => getComputedStyle(el).backgroundColor),
    );
  expect(colors).toEqual([
    "rgb(247, 223, 221)",
    "rgb(220, 240, 248)",
    "rgb(255, 240, 188)",
  ]);
  await expect(cell.getByRole("checkbox").first()).toContainText("강의실1");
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
  const mascot = banner.locator(".ap-turtle");
  await expect(banner).toBeVisible();
  await expect(mascot).toBeVisible();
  await expect(mascot.locator("img")).toBeVisible();
  await expect.poll(() => mascot.locator("img").evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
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
 await page.locator('#oe-room').selectOption('강의실 1');const font=await page.locator('.oe-room-timetable .oe-subject-line').first().evaluate(el=>parseFloat(getComputedStyle(el).fontSize));expect(font).toBeCloseTo(19*96/72,1);
 for(const route of ['curriculum','education-enrollments','education-journal','education-attendance']){await page.goto('/?view='+route,{waitUntil:'networkidle'});const titles=await page.locator('.oe-program-table tbody th,.ed-course-cell strong,#sj-program option,#ap-program option').allTextContents();expect(titles.length).toBeGreaterThan(0);expect(titles.join(' ')).not.toMatch(/\((오전|오후|5교시)\)/);}
});
