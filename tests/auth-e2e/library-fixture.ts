import { randomUUID } from "node:crypto";
import { expect, type Page, type Route } from "@playwright/test";
import { accessFixtureIds as ids, mockAccountAccessRoutes } from "../account-access-route-fixture";
import type { LibraryBook, LibraryHistory, LibraryList, LibrarySort, LibraryStatus } from "../../src/library-api";
import { compareLibraryBookNumbers, libraryBookNumber, parseLibraryBookNumber } from "../../src/library-book-number";

const origin = "https://gbqmrsyjxdoyusfcjlna.supabase.co";
export const copyIds = ["77000000-0000-4000-8000-000000000001", "77000000-0000-4000-8000-000000000002"];
export const bookTitle = "합성 도서 작은 숲";
export const isbn = "9788999999810";
export const borrower = { id: ids.learner, name: "합성 독자", institutionNumber: "합성-7" };
export const recipientToken = "77000000-0000-4000-8000-000000000009";
export const bookQR = (id: string, project: string = ids.project) => `hwasun:library:v1:book:${project}:${id}`;

type CatalogQuery = { search: string; status: LibraryStatus; sort: LibrarySort; needsInfo: boolean; offset: number; limit: number };
type ReferenceQuery = ({ kind: "list" } & CatalogQuery) | { kind: "book"; id: string };
type ReadingQuery =
  | (CatalogQuery & { kind: "ranking"; sort: "recommendations" | "loans" })
  | { kind: "reviews"; id: string; offset: number; limit: number };
type ReturnFeedback = { review: string; recommend: boolean };

const seoulDay = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" });
function addWeek(date: Date) {
  return new Date(date.getTime() + 7 * 86400000);
}

function catalogPage<T extends LibraryBook>(books: T[], q: CatalogQuery) {
  const needsLocation = (book: LibraryBook) => !book.storageLocation || book.condition === "missing";
  const available = (book: LibraryBook) => book.verified && !book.loaned && (book.condition ?? "ok") === "ok";
  const counts = {
    all: books.length, unverified: books.filter(b => !b.verified).length, available: books.filter(available).length,
    loaned: books.filter(b => b.loaned).length, needsInfo: books.filter(b => b.needsInfo).length,
    recheck: books.filter(b => b.recheckReason).length,
    locationNeeded: books.filter(needsLocation).length,
  };
  const results = books.filter(b =>
    ([b.title, libraryBookNumber(b), b.author, b.publisher, b.isbn ?? "", b.barcode ?? ""].some(t => t.includes(q.search)) ||
      b.kdcClassification === q.search || (b.kdcClassification?.startsWith("other:") && b.kdcClassification.slice(6).includes(q.search))) &&
    (!q.needsInfo || b.needsInfo) && (q.status === "all" || (q.status === "verified" && b.verified) ||
      (q.status === "unverified" && !b.verified) || (q.status === "loaned" && b.loaned) ||
      (q.status === "available" && available(b)) || (q.status === "recheck" && !!b.recheckReason) ||
      (q.status === "location-needed" && needsLocation(b))));
  const rank = (b: LibraryBook) => !b.verified ? 0 : b.loaned ? 2 : 1;
  results.sort((a,b) => (q.sort === "status" ? rank(a) - rank(b) : 0) || compareLibraryBookNumbers(a,b));
  return { counts, total: results.length, books: results.slice(q.offset, q.offset + q.limit) } satisfies LibraryList;
}

function referenceBook(serial: number): LibraryBook {
  return {
    id: `78000000-0000-4000-8000-${String(serial).padStart(12, "0")}`, serial, title: `합성 운영 도서 ${serial}`,
    author: "합성 글쓴이", publisher: "합성 출판사", note: "", barcode: null, revision: 1,
    verified: false, loaned: false, quick: false, needsInfo: false, manuallyAdded: false,
  };
}

/** Fictional server responses for the scoped browser flow. Database invariants run separately in PostgreSQL. */
export async function libraryFixture(page: Page, actor: "operator" | "staff" | "applicant" = "operator", testerBorrowers?: (typeof borrower)[]) {
  const accounts = await mockAccountAccessRoutes(page);
  const staff = accounts.accounts.get(ids.staff)!;
  staff.permissions.inventory.read = true;
  staff.permissions.learners.read = false;
  const inventory = () => accounts.accounts.get(ids[actor])?.permissions.inventory;
  const scopedTester = testerBorrowers !== undefined;
  const canRead = () => scopedTester || actor === "operator" || !!inventory()?.read;
  const canWrite = () => scopedTester || actor === "operator" || !!inventory()?.write;
  const roster = actor === "operator" ? [borrower] : (testerBorrowers ?? []);
  const books: Omit<LibraryBook, "manuallyAdded" | "quick" | "needsInfo">[] = copyIds.map((id, index) => ({ id, serial: index + 1, title: bookTitle, author: "합성 작가", publisher: "", note: "",
    barcode: index === 0 ? isbn : null, verified: index === 0, loaned: false, revision: 1 }));
  const addedIds = new Set<string>();
  const dismissedQuick = new Set<string>();
  const vacancies = new Set<string>();
  const deleted = new Map<string, typeof books[number]>();
  const registeredCopies = () => [...books, ...deleted.values()];
  const nextSerial = () => Math.max(0, ...registeredCopies().map(book => book.serial)) + 1;
  const issuedNumbers = () => [...registeredCopies().map(libraryBookNumber), ...vacancies];
  const aboveManualLimit = (number: string) =>
    number.split("-").some(part => Number(part) > 999_999_999) && !issuedNumbers().includes(number);
  const numberLimitError = (route: Route) =>
    route.fulfill({ status: 400, json: { code: "22023", message: "library_new_number_limit" } });
  const nextDisplayNumber = () => Math.max(0, ...issuedNumbers().map(number => Number(number.split("-")[0]))) + 1;
  const catalogQueries: CatalogQuery[] = [];
  const reference = {
    enabled: false, canInspect: false, discoveries: 0, queries: [] as ReferenceQuery[],
    books: Array.from({ length: 506 }, (_, i) => referenceBook(i + 1)), scans: [] as string[],
  };
  function presented(book: typeof books[number]) {
    const needsInfo = !book.author.trim() || !book.publisher.trim();
    const manuallyAdded = addedIds.has(book.id);
    return { ...book, manuallyAdded, quick: manuallyAdded && needsInfo && !dismissedQuick.has(book.id) && book.classificationCode == null, needsInfo };
  }
  const history = new Map<string, LibraryHistory[]>();
  const readingQueries: ReadingQuery[] = [];
  const feedbackByLoan = new Map<string, ReturnFeedback>();
  function readingFor(id: string) {
    const loans = (history.get(id) ?? []).filter(loan => !loan.cancelled);
    const entries = loans.flatMap(loan => {
      const feedback = loan.returnedAt && feedbackByLoan.get(loan.id);
      return feedback ? [feedback] : [];
    });
    const reviews = entries.filter(entry => entry.review);
    const counts = { loanCount: loans.length, reviewCount: reviews.length, recommendCount: entries.filter(entry => entry.recommend).length };
    return { counts, reviews };
  }
  const commands: Record<string, unknown>[] = [], reads: string[] = [];
  const walks: { after: number; request: string | null; command: Record<string, unknown> | null }[] = [];
  const confirmed = new Map<string, string>();
  const network = { dropNextCommittedResponse: false };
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
  await page.route(`${origin}/rest/v1/rpc/portal_library_catalog_source_v1`, route => {
    expect(scope(route)).toEqual({ p_project_id: ids.project, p_expected_actor_id: ids[actor] });
    reference.discoveries++;
    return route.fulfill({ json: { enabled: reference.enabled, canInspect: reference.enabled && reference.canInspect,
      inspectionProjectId: reference.enabled && reference.canInspect ? ids.otherProject : null } });
  });
  await page.route(`${origin}/rest/v1/rpc/portal_library_reference_v1`, route => {
    const q: ReferenceQuery = scope(route).p_query;
    reference.queries.push(q);
    if (!reference.enabled) return deny(route);
    const books = reference.books;
    if (q.kind === "list") return route.fulfill({ json: catalogPage(books, q) });
    expect(q.kind).toBe("book");
    const book = books.find(b => b.id === q.id);
    if (!book) return route.fulfill({ status: 400, json: { code: "22023", message: "library_book_unavailable" } });
    return route.fulfill({ json: { book, history: [] } });
  });
  await page.route(`${origin}/rest/v1/rpc/portal_library_inspect_qr_v1`, route => {
    const { p_qr: qr } = scope(route);
    reference.scans.push(qr);
    if (!reference.enabled || !reference.canInspect) return deny(route);
    const book = reference.books.find(book => bookQR(book.id, ids.otherProject) === qr);
    if (!book) return route.fulfill({ status: 400, json: { code: "22023", message: "library_book_unavailable" } });
    const alreadyVerified = book.verified;
    if (!alreadyVerified) { book.verified = true; book.revision++; }
    return route.fulfill({ json: { id: book.id, serial: book.serial, bookNumber: book.bookNumber, title: book.title, alreadyVerified } });
  });
  await page.route(`${origin}/rest/v1/rpc/portal_library_catalog_v1`, async route => {
    const q = scope(route).p_query;
    reads.push("list"); catalogQueries.push(q);
    expect(["serial","status"]).toContain(q.sort);
    if (!canRead()) return deny(route);
    return route.fulfill({ json: catalogPage(books.map(presented), q) });
  });
  await page.route(`${origin}/rest/v1/rpc/portal_library_reading_v1`, route => {
    const q: ReadingQuery = scope(route).p_query;
    readingQueries.push(q);
    reads.push(q.kind);
    if (!canRead()) return deny(route);
    if (q.kind === "reviews") {
      if (!books.some(b => b.id === q.id)) return route.fulfill({ status: 400, json: { code: "22023", message: "library_book_unavailable" } });
      const { counts, reviews } = readingFor(q.id);
      return route.fulfill({ json: { id: q.id, ...counts, reviews: reviews.slice(q.offset, q.offset + q.limit) } });
    }
    expect(q.kind).toBe("ranking");
    expect(["recommendations", "loans"]).toContain(q.sort);
    const catalog = books.map(book => ({ ...presented(book), ...readingFor(book.id).counts }));
    const { books: matching, counts } = catalogPage(catalog, { ...q, offset: 0, limit: catalog.length });
    const priority = (book: typeof catalog[number]) =>
      Math.max(book.recommendationLevel ?? Number((book.classificationCode ?? 0) % 10 === 1), Number(book.recommendCount > 0));
    const recommended = catalog.filter(book => priority(book) || book.loanCount > 0).length;
    const recommendations = q.sort === "recommendations";
    matching.sort((a, b) => (recommendations ? Number(priority(b)) - Number(priority(a)) : 0)
      || b.loanCount - a.loanCount || b.recommendCount - a.recommendCount || compareLibraryBookNumbers(a, b));
    return route.fulfill({ json: {
      counts: { ...counts, recommended },
      total: matching.length, books: matching.slice(q.offset, q.offset + q.limit),
    } });
  });
  await page.route(`${origin}/rest/v1/rpc/portal_library_title_search_v1`, route => {
    const { p_search, p_offset, p_limit } = scope(route);
    if (!canRead()) return deny(route);
    const consonants = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ";
    const initialForm = (value: string) => value.normalize("NFD").replace(/[ᄀ-ᄒ]/gu, jamo => consonants[jamo.charCodeAt(0)-0x1100])
      .replace(/[ᅡ-ᇿ\s]/gu, "");
    const query = p_search.trim().normalize("NFC").toLowerCase();
    const initials = initialForm(query), exact = parseLibraryBookNumber(query);
    const found = books.filter(book => libraryBookNumber(book) === exact || book.title.toLowerCase().normalize("NFC").includes(query)
      || (/^[ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ]+$/u.test(initials) && initialForm(book.title).includes(initials)));
    found.sort((a,b) => Number(libraryBookNumber(b) === exact) - Number(libraryBookNumber(a) === exact) || compareLibraryBookNumbers(a,b));
    const matches = found.slice(p_offset, p_offset+p_limit).map(({ id, serial, bookNumber, title, author, publisher, verified, loaned, condition }) =>
      ({ id, serial, bookNumber: bookNumber ?? null, title, author, publisher, verified, loaned, condition: condition ?? "ok" }));
    return route.fulfill({ json:{ books:matches, total:found.length } });
  });
  await page.route(`${origin}/rest/v1/rpc/portal_library_read_v1`, async route => {
    const q = scope(route).p_query;
    reads.push(q.kind);
    if (!canRead()) return deny(route);
    if (q.kind === "labels") {
      return route.fulfill({ json: { books: books.filter(b => b.verified && q.ids.includes(b.id)).map(presented) } });
    }
    if (q.kind === "barcode") {
      const matches = books.filter(b => b.barcode === q.barcode);
      return route.fulfill({ json: { books: matches.map(presented), total: matches.length } });
    }
    if (q.kind === "borrowers") {
      if (!canWrite() || !roster.length) return deny(route);
      const matches = roster.filter(b => [b.name, b.institutionNumber].some(t => t.includes(q.search)));
      return route.fulfill({ json: { borrowers: matches, total: matches.length } });
    }
    if (q.kind === "numberSlot") {
      if (aboveManualLimit(q.bookNumber)) return numberLimitError(route);
      const occupant = books.find(b => libraryBookNumber(b) === q.bookNumber);
      return route.fulfill({ json: { bookNumber: q.bookNumber,
        occupant: occupant ? { id: occupant.id, title: occupant.title, revision: occupant.revision } : null } });
    }
    if (q.kind === "vacantNumbers") {
      const numbers = [...vacancies].sort((a,b) => a.localeCompare(b, "en", { numeric:true }));
      return route.fulfill({ json: { numbers: numbers.slice(q.offset, q.offset + q.limit), total: numbers.length } });
    }
    expect(["book", "serial", "number"]).toContain(q.kind);
    const book = q.kind === "book" ? books.find(b => b.id === q.id) : books.find(b =>
      q.kind === "number" ? libraryBookNumber(b) === q.bookNumber : b.serial === q.serial && libraryBookNumber(b) === String(q.serial));
    if (!book) return route.fulfill({ status: 400, json: { code: "22023", message: "library_book_unavailable" } });
    return route.fulfill({ json: { book: presented(book), history: history.get(book.id) ?? [] } });
  });
  await page.route(`${origin}/rest/v1/rpc/portal_inventory_resolve_v1`, async route => {
    const body = scope(route);
    expect(body).toMatchObject({ p_kind: "recipient", p_value: recipientToken });
    if (!canWrite() || !roster.length) return deny(route);
    return route.fulfill({ json: { contractVersion: "smart-inventory-1", projectId: ids.project, actorId: ids[actor], kind: "recipient",
      recipient: { ...roster[0], qrToken: recipientToken, qrRevision: 1 } } });
  });
  await page.route(`${origin}/rest/v1/rpc/portal_library_walk_v1`, async route => {
    const { p_after_serial: after, p_request_id: request, p_command: cmd } = scope(route);
    walks.push({ after, request, command: cmd });
    if (!canRead() || (cmd && !canWrite())) return deny(route);
    if (cmd) {
      expect(cmd.op).toBe("verify");
      expect(request).toMatch(/^[a-f0-9-]{36}$/);
      const copy = books.find(book => book.serial === after && book.id === cmd.id)!;
      expect(copy).toBeDefined();
      const key = JSON.stringify(cmd);
      if (confirmed.has(request)) {
        expect(confirmed.get(request)).toBe(key);
      } else {
        if (copy.verified || copy.revision !== cmd.revision)
          return route.fulfill({ status: 409, json: { code: "40001", message: "library_revision_conflict" } });
        if (books.some(book => book.barcode === cmd.barcode) && !cmd.allowShared)
          return route.fulfill({ status: 400, json: { code: "23514", message: "library_shared_barcode" } });
        Object.assign(copy, { barcode: cmd.barcode, verified: true, revision: copy.revision + 1 });
        confirmed.set(request, key);
        commands.push(cmd);
        if (network.dropNextCommittedResponse) {
          network.dropNextCommittedResponse = false;
          return route.abort("connectionreset");
        }
      }
    } else {
      expect(cmd).toBeNull();
      expect(request).toBeNull();
    }
    const next = books.filter(book => !book.verified && book.serial > after).sort((a,b) => a.serial - b.serial)[0];
    return route.fulfill({ json: { book: next ? presented(next) : null } });
  });
  async function command(route: Route, withFeedback: boolean) {
    const body = scope(route), cmd = body.p_command;
    expect(body.p_request_id).toMatch(/^[a-f0-9-]{36}$/);
    expect(withFeedback).toBe("review" in cmd || "recommend" in cmd);
    if (withFeedback) expect(cmd.op).toBe("return");
    if (!canWrite() || (cmd.op === "delete" && actor !== "operator" && !inventory()?.delete)) return deny(route);
    commands.push(cmd);
    if (cmd.op === "create") {
      const serial = nextSerial(), displayed = nextDisplayNumber();
      const book = { serial, ...(displayed !== serial ? { bookNumber: String(displayed) } : {}),
        id: randomUUID(), title: cmd.title, author: cmd.author ?? "", publisher: cmd.publisher ?? "", note: "",
        barcode: cmd.barcode, isbn: cmd.isbn ?? null, kdcClassification: cmd.kdcClassification ?? null,
        storageLocation: cmd.storageLocation ?? "", verified: true, loaned: false, revision: 1 };
      addedIds.add(book.id);
      books.push(book);
      return route.fulfill({ json: { id: book.id } });
    }
    const book = books.find(b => b.id === cmd.id);
    if (!book) return route.fulfill({ status: 400, json: { code: "22023", message: "library_book_unavailable" } });
    if (cmd.revision !== book.revision) return route.fulfill({ status:409, json:{ code:"40001", message:"library_revision_conflict" } });
    if (cmd.op === "copy") {
      const parentNumber = book.bookNumber?.split("-")[0] ?? String(book.serial);
      const prefix = `${parentNumber}-`;
      const lastSuffix = Math.max(0, ...issuedNumbers().filter(number => number.startsWith(prefix)).map(number => Number(number.slice(prefix.length))));
      const firstSerial = nextSerial();
      const copies = Array.from({ length: cmd.count }, (_, index) => ({
        id: randomUUID(), serial: firstSerial + index, bookNumber: prefix + (lastSuffix + 1 + index),
        title: book.title, author: book.author, publisher: book.publisher, note: "", isbn: book.isbn ?? null,
        classificationCode: book.classificationCode ?? null, recommendationLevel: book.recommendationLevel, kdcClassification: book.kdcClassification ?? null,
        barcode: null, verified: false, loaned: false, revision: 1,
      }));
      copies.forEach(copy => addedIds.add(copy.id));
      books.push(...copies);
      return route.fulfill({ json: { id: copies[0].id } });
    }
    if (cmd.op === "delete") {
      if (book.loaned) return deny(route);
      vacancies.add(libraryBookNumber(book));
      deleted.set(book.id, book);
      books.splice(books.indexOf(book), 1);
    } else if (cmd.op === "verify_manually") {
      if (book.verified) return route.fulfill({ status:409, json:{code:"40001",message:"library_book_already_verified"} });
      book.verified = true;
    } else if (cmd.op === "unverify") {
      expect(book.verified && !book.loaned).toBe(true);
      book.verified = false; book.barcode = null;
    } else if (cmd.op === "edit") {
      if (cmd.numberChange) {
        const { bookNumber, expectedOccupant } = cmd.numberChange;
        if (aboveManualLimit(bookNumber)) return numberLimitError(route);
        const other = books.find(b => libraryBookNumber(b) === bookNumber);
        if ((other?.id ?? null) !== (expectedOccupant?.id ?? null) || other?.revision !== expectedOccupant?.revision)
          return route.fulfill({ status:409, json:{code:"40001",message:"library_revision_conflict"} });
        const oldNumber = libraryBookNumber(book);
        if (other && other !== book) {
          other.bookNumber = oldNumber;
          other.revision++;
        } else if (!other) {
          vacancies.add(oldNumber);
        }
        vacancies.delete(bookNumber);
        book.bookNumber = bookNumber;
      }
      if (cmd.dismissQuick || cmd.classificationCode != null) dismissedQuick.add(book.id);
      Object.assign(book, { title: cmd.title, author: cmd.author, publisher: cmd.publisher, note: cmd.note,
        ...(cmd.classificationCode === undefined ? {} : { classificationCode: cmd.classificationCode }),
        ...(cmd.recommendationLevel === undefined ? {} : { recommendationLevel: cmd.recommendationLevel }),
        ...(cmd.kdcClassification === undefined ? {} : { kdcClassification: cmd.kdcClassification }),
        ...(cmd.barcode === undefined ? {} : { barcode: cmd.barcode }), ...(cmd.isbn === undefined ? {} : { isbn: cmd.isbn }),
        ...(cmd.storageLocation === undefined ? {} : { storageLocation: cmd.storageLocation }) });
    } else if (cmd.op === "condition") {
      expect(cmd.reason?.trim()).toBeTruthy();
      expect(cmd.condition).not.toBe(book.condition ?? "ok");
      book.condition = cmd.condition;
    } else if (cmd.op === "recheck") {
      Object.assign(book, { recheckReason: cmd.reason, recheckNote: cmd.note ?? null });
    } else if (cmd.op === "loan") {
      expect(book.verified && !book.loaned).toBe(true);
      const holder = cmd.recipientToken === recipientToken ? roster[0] : roster.find(person => person.id === cmd.borrowerId);
      if (!holder) return deny(route);
      const manual = cmd.bookSelection !== "qr" || !cmd.recipientToken;
      if (manual) expect(cmd.approverName?.trim()).toBeTruthy();
      else expect(cmd.approverName).toBeUndefined();
      const now = new Date();
      book.loaned = true;
      history.set(book.id, [{ id: randomUUID(), loanedAt: now.toISOString(), returnedAt: null, borrowerName: holder.name,
        bookSelection: cmd.bookSelection ?? null, rentalKind: manual ? "manual" : "qr", approverName: cmd.approverName ?? null,
        dueDate: seoulDay.format(addWeek(now)), extendedAt: null }, ...(history.get(book.id) ?? [])]);
    } else if (cmd.op === "renew") {
      const loan = history.get(book.id)?.find(row => row.id === cmd.loanId);
      expect(loan).toMatchObject({ returnedAt: null, extendedAt: null });
      expect(loan?.dueDate).toBeTruthy();
      loan!.dueDate = addWeek(new Date(loan!.dueDate!)).toISOString().slice(0, 10);
      loan!.extendedAt = new Date().toISOString();
      loan!.extendedByName = "가상 처리자";
    } else {
      expect(cmd.op).toBe("return");
      expect(book.loaned).toBe(true);
      const active = history.get(book.id)?.find(loan => !loan.cancelled && !loan.returnedAt);
      if (!active) return route.fulfill({ status: 409, json: { code: "40001", message: "library_no_open_loan" } });
      if (withFeedback) feedbackByLoan.set(active.id, { review: cmd.review ?? "", recommend: cmd.recommend ?? false });
      book.loaned = false; active.returnedAt = new Date().toISOString();
    }
    book.revision++;
    return route.fulfill({ json: { id: book.id } });
  }
  await page.route(`${origin}/rest/v1/rpc/portal_library_command_v1`, route => command(route, false));
  await page.route(`${origin}/rest/v1/rpc/portal_library_return_review_v1`, route => command(route, true));
  return { books, commands, reads, history, feedbackByLoan, readingQueries, staff, walks, network, catalogQueries, accounts, addedIds, reference };
}

/** Synthetic ranking data deliberately separates a recommendation from a high loan count. */
export async function rankedLibraryFixture(page: Page) {
  const service = await libraryFixture(page);
  const template = service.books[0];
  service.books.length = 0;
  const samples = [
    { title: "물길 따라", loans: 7 },
    { title: "나무의 이름", loans: 3, recommendations: 2 },
    { title: "마을의 역사", loans: 4, classificationCode: 201 },
    { title: "겨울 해변", loans: 1, cancelled: true },
    { title: "작은 우주", loans: 5, recommendations: 1 },
    { title: "들꽃 수첩", loans: 0, classificationCode: 101 },
  ];
  samples.forEach(({ title, loans, recommendations, classificationCode, cancelled }, index) => {
    const id = randomUUID(), serial = index + 1;
    service.books.push({ ...template, id, serial, title, classificationCode, publisher: "합성 출판사", barcode: `RANK-${serial}` });
    service.history.set(id, Array.from({ length: loans }, (_, i) => {
      const loanId = randomUUID();
      if (i < (recommendations ?? 0)) service.feedbackByLoan.set(loanId, { review: "", recommend: true });
      return { id: loanId, borrowerName: borrower.name, cancelled, bookSelection: "qr" as const,
        loanedAt: new Date(Date.UTC(2026, 8, 27 - i * 3)).toISOString(),
        returnedAt: new Date(Date.UTC(2026, 8, 28 - i * 3)).toISOString() };
    }));
  });
  return service;
}
