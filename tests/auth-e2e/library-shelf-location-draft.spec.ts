import { expect, test } from "@playwright/test";
import { loginAccessActor } from "../account-access-route-fixture";
import { libraryFixture } from "./library-fixture";

test("drafts a saved shelf observation as the catalog location without writing until the memo is confirmed", async ({ page }) => {
  const { books } = await libraryFixture(page);
  const ledgerLocation = "도서관 A-1";
  const checkedLocation = "강의실 B-2";
  const inspectionTime = "2026-12-01T02:00:00Z";
  const session = { id: "76000000-0000-4000-8000-000000000002", startedAt: inspectionTime, closedAt: null };
  books[0].storageLocation = ledgerLocation;
  const book = books[0];
  const copies = books.map((item, index) => ({
    id: item.id, serial: item.serial, title: item.title, expected: ledgerLocation,
    observed: index === 0 ? checkedLocation : null, observedAt: index === 0 ? inspectionTime : null,
    note: null as string | null, loaned: false, status: index === 0 ? "mismatch" : "unverified",
  }));
  const edits: unknown[] = [];
  await page.route("**/rpc/portal_library_shelf_audit_v2", route => {
    const data = route.request().postDataJSON();
    if (data.p_action === "list") return route.fulfill({ json: { sessions: [session] } });
    if (data.p_action === "detail") return route.fulfill({ json: { ...session, copies, lastLocation: checkedLocation } });
    expect(data.p_action).toBe("edit");
    expect(data.p_audit_id).toBe(session.id);
    expect(data.p_book_id).toBe(book.id);
    edits.push(data.p_payload);
    const { command, note } = data.p_payload;
    Object.assign(book, { storageLocation: command.storageLocation, author: command.author, revision: book.revision + 1 });
    Object.assign(copies[0], { note, noteAt: inspectionTime });
    return route.fulfill({ json: copies[0] });
  });

  await loginAccessActor(page, "operator");
  await page.goto("/?view=operations-library");
  await page.getByRole("button", { name: "서가 점검", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "서가 점검 도서" });
  const apply = panel.getByRole("button", { name: "확인 위치로 채우기" });
  const save = panel.getByRole("button", { name: "메모·변경 저장" });
  const open = (index: number) => page.getByRole("button", { name: `도서 번호 ${books[index].serial} ${books[index].title}`, exact: true }).click();

  await open(1);
  await expect(panel.getByRole("button", { name: "도서 정보 수정" })).toBeVisible();
  await expect(apply).toHaveCount(0);
  await panel.getByRole("button", { name: "닫기", exact: true }).click();
  await open(0);
  await apply.click();
  const location = panel.getByLabel("보관 위치", { exact: true });
  const memo = panel.getByRole("textbox", { name: "점검 메모", exact: true });
  const author = panel.getByLabel("저자", { exact: true });
  await expect(location).toHaveValue(checkedLocation);
  await expect(save).toBeDisabled();
  expect(edits).toHaveLength(0);
  expect(book.storageLocation).toBe(ledgerLocation);

  await panel.getByRole("button", { name: "수정 취소" }).click();
  await panel.getByRole("combobox", { name: "실물 상태", exact: true }).selectOption("damaged");
  await expect(apply).toBeDisabled();
  await panel.getByRole("combobox", { name: "실물 상태", exact: true }).selectOption("ok");
  await author.fill("합성 지은이 변경");
  await memo.fill("강의실에서 실물을 확인함");
  await apply.click();
  await expect(author).toHaveValue("합성 지은이 변경");
  await expect(memo).toHaveValue("강의실에서 실물을 확인함");
  expect(edits).toHaveLength(0);
  await save.click();
  await expect(panel.getByRole("region", { name: "저장된 점검 메모" })).toContainText("강의실에서 실물을 확인함");
  expect(edits).toHaveLength(1);
  expect(edits[0]).toMatchObject({
    note: "강의실에서 실물을 확인함",
    command: { op: "edit", id: book.id, storageLocation: checkedLocation, author: "합성 지은이 변경" },
  });

  await panel.getByRole("button", { name: "닫기", exact: true }).click();
  await open(0);
  await expect(panel.getByRole("button", { name: "도서 정보 수정" })).toBeVisible();
  await expect(apply).toHaveCount(0);
  await panel.getByRole("button", { name: "도서 정보 수정" }).click();
  await expect(location).toHaveValue(checkedLocation);
  await expect(panel.getByText(ledgerLocation, { exact: true })).toBeVisible();
});
