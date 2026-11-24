import { randomUUID } from "node:crypto";
import { expect, type Page, type Route } from "@playwright/test";
import { accessFixtureIds as ids, mockAccountAccessRoutes } from "../account-access-route-fixture";

const origin = "https://gbqmrsyjxdoyusfcjlna.supabase.co";
export const copyIds = ["77000000-0000-4000-8000-000000000001", "77000000-0000-4000-8000-000000000002"];
export const bookTitle = "합성 도서 작은 숲";
export const isbn = "9788999999810";
export const borrower = { id: ids.learner, name: "합성 독자", institutionNumber: "합성-7" };
export const recipientToken = "77000000-0000-4000-8000-000000000009";
export const bookQR = (id: string, project: string = ids.project) => `hwasun:library:v1:book:${project}:${id}`;

type History = { id: string; borrowerName: string; loanedAt: string; returnedAt: string | null };

/** Fictional server responses for the scoped browser flow. Database invariants run separately in PostgreSQL. */
export async function libraryFixture(page: Page, actor: "operator" | "staff" = "operator") {
  const accounts = await mockAccountAccessRoutes(page);
  const staff = accounts.accounts.get(ids.staff)!;
  staff.permissions.inventory.read = true;
  staff.permissions.learners.read = false;
  const books = copyIds.map((id, index) => ({ id, serial: index + 1, title: bookTitle, author: "합성 작가", publisher: "", note: "",
    barcode: index === 0 ? isbn : null, verified: index === 0, loaned: false, revision: 1 }));
  const history = new Map<string, History[]>();
  const commands: Record<string, unknown>[] = [], reads: string[] = [];
  function scope(route: Route) {
    const req = route.request(), body = req.postDataJSON();
    expect(req.method()).toBe("POST");
    const jwt = req.headers().authorization?.replace(/^Bearer /i, "");
    expect(JSON.parse(Buffer.from(jwt!.split(".")[1], "base64url").toString()).sub).toBe(ids[actor]);
    expect(body.p_project_id).toBe(ids.project);
    expect(body.p_expected_actor_id).toBe(ids[actor]);
    return body;
  }
  const deny = (route: Route) => route.fulfill({ status: 403, json: { code: "42501", message: "library access denied" } });
  await page.route(`${origin}/rest/v1/rpc/portal_library_read_v1`, async route => {
    const q = scope(route).p_query;
    reads.push(q.kind);
    if (actor === "staff" && !staff.permissions.inventory.read) return deny(route);
    if (q.kind === "list") {
      const counts = { all: books.length, unverified: books.filter(b => !b.verified).length,
        available: books.filter(b => b.verified && !b.loaned).length, loaned: books.filter(b => b.loaned).length };
      const results = books.filter(b => [b.title, b.serial.toString(), b.author, b.barcode ?? ""].some(t => t.includes(q.search)) &&
        (q.status === "all" || (q.status === "verified" && b.verified) || (q.status === "unverified" && !b.verified) ||
         (q.status === "loaned" && b.loaned) || (q.status === "available" && b.verified && !b.loaned)));
      return route.fulfill({ json: { counts, total: results.length, books: results.slice(q.offset, q.offset + q.limit) } });
    }
    if (q.kind === "labels") {
      return route.fulfill({ json: { books: books.filter(b => b.verified && q.ids.includes(b.id)) } });
    }
    if (q.kind === "barcode") {
      const matches = books.filter(b => b.barcode === q.barcode);
      return route.fulfill({ json: { books: matches, total: matches.length } });
    }
    if (q.kind === "borrowers") {
      if (actor === "staff") return deny(route);
      const matches = [borrower].filter(b => [b.name, b.institutionNumber].some(t => t.includes(q.search)));
      return route.fulfill({ json: { borrowers: matches, total: matches.length } });
    }
    expect(q.kind).toBe("book");
    const book = books.find(b => b.id === q.id);
    expect(book).toBeDefined();
    return route.fulfill({ json: { book, history: history.get(q.id) ?? [] } });
  });
  await page.route(`${origin}/rest/v1/rpc/portal_inventory_resolve_v1`, async route => {
    const body = scope(route);
    expect(body).toMatchObject({ p_kind: "recipient", p_value: recipientToken });
    if (actor === "staff") return deny(route);
    return route.fulfill({ json: { contractVersion: "smart-inventory-1", projectId: ids.project, actorId: ids[actor], kind: "recipient",
      recipient: { ...borrower, qrToken: recipientToken, qrRevision: 1 } } });
  });
  await page.route(`${origin}/rest/v1/rpc/portal_library_command_v1`, async route => {
    const body = scope(route), cmd = body.p_command;
    expect(body.p_request_id).toMatch(/^[a-f0-9-]{36}$/);
    commands.push(cmd);
    if (actor === "staff") return deny(route);
    if (cmd.op === "create") {
      const book = { ...books[0], serial: books.length + 1, id: randomUUID(), title: cmd.title, author: "", barcode: cmd.barcode, revision: 1 };
      books.push(book);
      return route.fulfill({ json: { id: book.id } });
    }
    const book = books.find(b => b.id === cmd.id)!;
    expect(cmd.revision).toBe(book.revision);
    if (cmd.op === "verify") {
      expect(cmd.allowShared).toBe(true);
      book.barcode = cmd.barcode; book.verified = true;
    } else if (cmd.op === "unverify") {
      expect(book.verified && !book.loaned).toBe(true);
      book.verified = false; book.barcode = null;
    } else if (cmd.op === "edit") {
      Object.assign(book, { title: cmd.title, author: cmd.author, publisher: cmd.publisher, note: cmd.note });
    } else if (cmd.op === "loan") {
      expect(book.verified && !book.loaned).toBe(true);
      expect(cmd.borrowerId === borrower.id || cmd.recipientToken === recipientToken).toBe(true);
      book.loaned = true;
      history.set(book.id, [{ id: randomUUID(), loanedAt: new Date().toISOString(), returnedAt: null, borrowerName: borrower.name }, ...(history.get(book.id) ?? [])]);
    } else {
      expect(cmd.op).toBe("return");
      expect(book.loaned).toBe(true);
      book.loaned = false; history.get(book.id)![0].returnedAt = new Date().toISOString();
    }
    book.revision++;
    return route.fulfill({ json: { id: book.id } });
  });
  return { books, commands, reads, history, staff };
}
