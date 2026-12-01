import type { SupabaseClient } from "@supabase/supabase-js";
import { opsUUID } from "./operations-model";
import { parseInventoryResolve } from "./smart-inventory-model";
import { validLibraryClassification } from "./library-label-layout";
import type { NumberReviewCopy } from "./library-number-review-model";
import { libraryBookNumber, parseLibraryBookNumber } from "./library-book-number";
export { compareLibraryBookNumbers, libraryBookNumber, parseLibraryBookNumber } from "./library-book-number";

export type LibraryStatus = "all" | "unverified" | "available" | "loaned" | "verified" | "location-needed" | "recheck";
export type LibrarySort = "serial" | "status";
export type LibraryCopyCondition = "ok" | "missing" | "damaged";
export const libraryRecheckReasons = {
  barcode: "바코드·ISBN", title: "도서명", author: "저자", publisher: "출판사",
  classification: "도서 분류번호", location: "보관 위치", physical: "실물 상태", other: "기타",
} as const;
export type LibraryRecheckReason = keyof typeof libraryRecheckReasons;
export type LibraryBook = {
  id: string; serial: number; title: string; author: string; publisher: string; note: string;
  barcode: string | null; verified: boolean; loaned: boolean; revision: number; quick: boolean; needsInfo: boolean; manuallyAdded: boolean;
  bookNumber?: string;
  classificationCode?: number | null;
  storageLocation?: string; isbn?: string | null; condition?: LibraryCopyCondition;
  recheckReason?: LibraryRecheckReason | null; recheckNote?: string | null;
};
export function libraryBookStatus(book: Pick<LibraryBook, "loaned" | "verified" | "condition">) {
  if (book.loaned) return "대여 중";
  if (book.condition === "missing") return "위치 확인 필요";
  if (book.condition === "damaged") return "훼손 · 대여 보류";
  return book.verified ? "대여 가능" : "실물 미확인";
}
export type BookSelection = "qr" | "ledger" | "serial";
export type LibraryHistory = { id: string; borrowerName: string | null; loanedAt: string; returnedAt: string | null;
  bookSelection: BookSelection | null; returnSelection?: "qr" | "serial" | null; cancelled?: boolean;
  rentalKind?: "qr" | "manual" | null; approverName?: string | null;
  dueDate?: string | null; extendedAt?: string | null; extendedByName?: string | null };
export type LibraryCopyEvent = { id: string; actorId: string; when: string; action: "condition" | "correct_loan" | "correct_return";
  reason: string; loanId: string | null; priorReturnedAt: string | null };
export type LibraryBorrower = { id: string; name: string; institutionNumber: string };
export type LibraryBorrowerLoanLookup = { borrowerId: string; loanId?: never } | { loanId: string; borrowerId?: never };
export type LibraryBorrowerLoans = {
  borrower: LibraryBorrower;
  counts: { total: number; returned: number; current: number };
  loans: { loanId: string; bookId: string; bookNumber: string; title: string; loanedAt: string; dueDate: string | null; extendedAt: string | null }[];
};
export type LibraryCounts = Record<"all" | "unverified" | "available" | "loaned" | "needsInfo", number> & { locationNeeded?: number; recheck?: number };
export type LibraryList = { books: LibraryBook[]; total: number; counts: LibraryCounts };
type Target = { id: string; revision: number };
export type LibraryNumberSlot = { bookNumber: string; occupant: (Target & { title: string }) | null };
export type LibraryNumberChange = { bookNumber: string; expectedOccupant: Target | null };
export type LibraryVerification = Target & { barcode: string; allowShared: boolean; requestId: string };
export type LibraryCommand =
  | { op: "verify"; barcode: string; allowShared: boolean } & Target
  | { op: "verify_manually" } & Target
  | { op: "create"; title: string; barcode: string; allowShared: boolean; author?: string; publisher?: string;
      storageLocation?: string; isbn?: string | null }
  | { op: "edit"; title: string; author: string; publisher: string; note: string; classificationCode?: number | null;
      storageLocation?: string; isbn?: string | null; barcode?: string; allowShared?: boolean;
      numberChange?: LibraryNumberChange; dismissQuick?: true } & Target
  | { op: "recheck"; reason: LibraryRecheckReason | null; note?: string } & Target
  | { op: "copy"; count: number } & Target
  | { op: "condition"; condition: LibraryCopyCondition; reason: string } & Target
  | { op: "correct_loan" | "correct_return"; loanId: string; reason: string } & Target
  | { op: "renew"; loanId: string } & Target
  | { op: "loan"; bookSelection: BookSelection; approverName?: string } & Target & ({ borrowerId: string; recipientToken?: never } | { recipientToken: string; borrowerId?: never })
  | { op: "return"; bookSelection?: "qr" | "serial" } & Target
  | { op: "unverify" | "delete" } & Target;
export type LibraryCirculationOperation = "loan" | "return" | "correct_loan" | "correct_return" | "renew";
export type LibraryCirculationReceipt = { id: string; operation: LibraryCirculationOperation };
type LibraryDetail = { book: LibraryBook; history: LibraryHistory[]; events?: LibraryCopyEvent[] };
export interface LibraryApi {
  list(search: string, status: LibraryStatus, offset: number, limit?: number, options?: {sort?: LibrarySort; needsInfo?: boolean}): Promise<LibraryList>;
  labelBooks(ids: string[]): Promise<LibraryBook[]>;
  book(id: string): Promise<LibraryDetail>;
  bySerial(serial: number | string): Promise<LibraryDetail>;
  numberSlot(bookNumber: string): Promise<LibraryNumberSlot>;
  vacantNumbers(offset: number, limit: number): Promise<{ numbers: string[]; total: number }>;
  reviewNumbers(serials: number[]): Promise<NumberReviewCopy[]>;
  shared(barcode: string): Promise<{ books: LibraryBook[]; total: number }>;
  walk(afterSerial: number, verification?: LibraryVerification): Promise<LibraryBook | null>;
  borrowers(search: string, offset: number, limit?: number): Promise<{ borrowers: LibraryBorrower[]; total: number }>;
  borrowerLoans(lookup: LibraryBorrowerLoanLookup): Promise<LibraryBorrowerLoans>;
  resolveRecipient(token: string): Promise<LibraryBorrower>;
  command(command: LibraryCommand, requestId?: string): Promise<{ id: string }>;
  circulationReceipt(requestId: string): Promise<LibraryCirculationReceipt | null>;
}
type LibraryInspection = { id: string; serial: number; bookNumber?: string; title: string; alreadyVerified: boolean };
export type LibraryCatalogApi = Pick<LibraryApi, "list" | "book"> & {
  inspectQR(qr: string, bookId: string): Promise<LibraryInspection>;
};
type LibraryScope = { projectId: string; userId: string };
export class LibraryError extends Error {
  constructor(readonly code: "shared_barcode" | "conflict" | "access" | "invalid" | "unavailable", message: string) { super(message); }
}
const libraryErrors = new Map<string, [LibraryError["code"], string]>([
  ["library_new_number_limit", ["invalid", "새로 지정하는 기본번호와 복본 순번은 각각 999,999,999 이하로 입력해 주세요. 이미 발급된 번호는 계속 사용할 수 있습니다."]],
  ["library_invalid_barcode", ["invalid", "책에 인쇄된 바코드인지 확인한 뒤 다시 스캔해 주세요."]],
  ["library_invalid_recheck_reason", ["invalid", "재확인 항목과 기타 내용을 확인해 주세요."]],
  ["library_invalid_isbn", ["invalid", "ISBN 10자리 또는 13자리를 확인해 주세요."]],
  ["library_manual_approver_required", ["invalid", "임의대여를 승인한 담당자의 이름을 입력해 주세요."]],
  ["library_invalid_approver_name", ["invalid", "승인자 이름을 한 줄로 입력해 주세요."]],
  ["library_renew_target_changed", ["conflict", "현재 대여 기록이 바뀌었습니다. 도서를 다시 조회해 주세요."]],
  ["library_loan_already_extended", ["conflict", "이미 반납 기한을 한 번 연장했습니다. 최신 기한을 다시 조회해 주세요."]],
  ["library_condition_blocks_loan", ["invalid", "분실 의심 또는 훼손으로 대여가 보류된 도서입니다."]],
  ["library_correction_target_changed", ["conflict", "최신 대여·반납 기록이 바뀌었습니다. 다시 조회해 주세요."]],
  ["library_copy_condition_unchanged", ["invalid", "현재 상태와 다른 상태를 선택해 주세요."]],
  ["library_invalid_classification", ["invalid", "도서 분류번호를 확인해 주세요."]],
  ["library_shared_barcode", ["shared_barcode", "같은 바코드를 쓰는 책이 있습니다. 복본인지 확인해 주세요."]],
  ["library_book_already_verified", ["conflict", "이미 실물 확인을 마친 책입니다. 도서대장을 갱신해 주세요."]],
  ["library_book_unverified", ["invalid", "실물 미확인 도서입니다. 도서대장에서 먼저 바코드를 대조해 주세요."]],
  ["library_book_on_loan", ["conflict", "현재 대여 중인 도서입니다. 반납한 뒤 다시 진행해 주세요."]],
  ["library_no_open_loan", ["conflict", "현재 반납할 대여 기록이 없습니다. 도서 상태를 다시 확인해 주세요."]],
  ["library_borrower_unavailable", ["invalid", "현재 명부에서 대여자를 확인할 수 없습니다. 이름을 다시 찾거나 대여자 QR을 다시 읽어 주세요."]],
  ["library_invalid_borrower_query", ["invalid", "대여자나 대여 기록을 다시 선택해 주세요."]],
  ["library_borrower_permission_required", ["access", "대여자 명부를 보려면 교육생 열람 권한이 필요합니다."]],
  ["library_labels_unavailable", ["conflict", "선택한 책의 실물 확인 상태가 바뀌었습니다. 목록을 갱신한 뒤 다시 선택해 주세요."]],
  ["library_book_unavailable", ["invalid", "현재 도서대장에서 이 책을 찾을 수 없습니다."]],
  ["library_original_book", ["invalid", "기존 대장에서 가져온 도서는 삭제할 수 없습니다."]],
  ["library_delete_permission_required", ["access", "추가한 도서를 삭제하려면 물품 삭제 권한이 필요합니다."]],
  ["library_revision_conflict", ["conflict", "다른 담당자가 도서 정보를 변경했습니다. 최신 상태를 확인해 주세요."]],
  ["library_walk_target_changed", ["conflict", "선택한 도서 번호와 도서 정보가 일치하지 않습니다. 대장에서 다시 선택해 주세요."]],
]);
function malformed(): never { throw new LibraryError("unavailable", "도서 원장 응답을 확인하지 못했습니다. 다시 조회해 주세요."); }
function row(input: unknown): Record<string, unknown> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return malformed();
  return input as Record<string, unknown>;
}
function text(input: unknown): string { return typeof input === "string" ? input : malformed(); }
function optional(input: unknown) { return input === null ? null : text(input); }
function id(input: unknown) { return opsUUID(input) ? input : malformed(); }
function integer(input: unknown) { return typeof input === "number" && Number.isSafeInteger(input) && input >= 0 ? input : malformed(); }
function bool(input: unknown) { return typeof input === "boolean" ? input : malformed(); }
function rows<T>(input: unknown, parse: (item: unknown) => T): T[] { return Array.isArray(input) ? input.map(parse) : malformed(); }
function displayNumber(value: unknown): string {
  const number = text(value);
  return parseLibraryBookNumber(number) === number ? number : malformed();
}
function optionalDisplayNumber(value: unknown): string | undefined {
  if (value == null) return undefined;
  return displayNumber(value);
}
function parseCondition(value: unknown): LibraryCopyCondition {
  return value === "ok" || value === "missing" || value === "damaged" ? value : malformed();
}
function parseBook(input: unknown): LibraryBook {
  const b = row(input);
  const serial = integer(b.serial);
  const bookNumber = optionalDisplayNumber(b.bookNumber);
  const code = b.classificationCode;
  if (code != null && !validLibraryClassification(code)) return malformed();
  const condition = parseCondition(b.condition ?? "ok");
  const reason = b.recheckReason ?? null;
  if (reason !== null && (typeof reason !== "string" || !Object.hasOwn(libraryRecheckReasons, reason))) return malformed();
  return { id: id(b.id), serial, bookNumber, title: text(b.title), author: text(b.author), publisher: text(b.publisher), note: text(b.note), barcode: optional(b.barcode), verified: bool(b.verified), loaned: bool(b.loaned), revision: integer(b.revision), quick: bool(b.quick), needsInfo: bool(b.needsInfo), manuallyAdded: bool(b.manuallyAdded), classificationCode: code ?? null,
    condition, storageLocation: text(b.storageLocation ?? ""), isbn: optional(b.isbn ?? null),
    recheckReason: reason as LibraryRecheckReason | null, recheckNote: reason === "other" ? optional(b.recheckNote ?? null) : null };
}
function timestamp(input: unknown) {
  const value = text(input);
  if (!Number.isFinite(Date.parse(value))) return malformed();
  return value;
}
function optionalDate(input: unknown) {
  const value = optional(input ?? null);
  if (value !== null && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) ||
      new Date(value).toISOString().slice(0, 10) !== value)) return malformed();
  return value;
}
function parseHistory(input: unknown): LibraryHistory {
  const h = row(input);
  const bookSelection = h.bookSelection ?? null;
  if (bookSelection !== null && bookSelection !== "qr" && bookSelection !== "ledger" && bookSelection !== "serial") return malformed();
  const returnSelection = h.returnSelection ?? null;
  if (returnSelection !== null && returnSelection !== "qr" && returnSelection !== "serial") return malformed();
  const rentalKind = h.rentalKind ?? null;
  if (rentalKind !== null && rentalKind !== "qr" && rentalKind !== "manual") return malformed();
  const dueDate = optionalDate(h.dueDate);
  return { id: id(h.id), borrowerName: optional(h.borrowerName), loanedAt: timestamp(h.loanedAt),
    returnedAt: h.returnedAt === null ? null : timestamp(h.returnedAt), bookSelection, returnSelection, cancelled: bool(h.cancelled ?? false),
    rentalKind, dueDate, approverName: optional(h.approverName ?? null), extendedByName: optional(h.extendedByName ?? null),
    extendedAt: h.extendedAt == null ? null : timestamp(h.extendedAt) };
}
function parseCopyEvent(input: unknown): LibraryCopyEvent {
  const e = row(input), action = e.action;
  if (action !== "condition" && action !== "correct_loan" && action !== "correct_return") return malformed();
  return { id: id(e.id), actorId: id(e.actorId), when: timestamp(e.when), action, reason: text(e.reason),
    loanId: e.loanId === null ? null : id(e.loanId), priorReturnedAt: e.priorReturnedAt === null ? null : timestamp(e.priorReturnedAt) };
}
function parseDetail(r: Record<string, unknown>): LibraryDetail {
  return { book: parseBook(r.book), history: rows(r.history, parseHistory), events: rows(r.events ?? [], parseCopyEvent) };
}
function parseBorrower(input: unknown): LibraryBorrower {
  const b = row(input);
  return { id: id(b.id), name: text(b.name), institutionNumber: text(b.institutionNumber) };
}
function parseBooks(result: Record<string, unknown>) {
  return { books: rows(result.books, parseBook), total: integer(result.total) };
}

function scopedLibraryCall(client: SupabaseClient, scope: LibraryScope, active: () => boolean, onReadDenied?: () => void) {
  const checkScope = () => {
    if (!active()) throw new LibraryError("access", "계정 또는 프로젝트가 변경됐습니다. 현재 원장을 다시 열어 주세요.");
  };
  return async function call(name: string, args: Record<string, unknown>, requiresOnlyRead = false) {
    checkScope();
    const { data, error } = await client.rpc(name, { p_project_id: scope.projectId, p_expected_actor_id: scope.userId, ...args });
    checkScope();
    if (error) {
      const known = libraryErrors.get(error.message);
      if (known) throw new LibraryError(known[0], known[1]);
      if (error.code === "42501" || error.code === "28000") {
        if (requiresOnlyRead) onReadDenied?.();
        throw new LibraryError("access", "현재 기관의 도서 업무 권한과 로그인 상태를 확인해 주세요.");
      }
      if (error.code === "40001" || error.code === "23505") throw new LibraryError("conflict", "도서 상태가 바뀌었습니다. 최신 상태를 확인해 주세요.");
      if (error.code === "22023" || error.code === "23514" || error.code === "P0002") throw new LibraryError("invalid", "입력한 내용과 도서·대여자의 현재 상태를 다시 확인해 주세요.");
      throw new LibraryError("unavailable", "서버 응답을 확인하지 못했습니다. 같은 요청으로 다시 시도해 주세요.");
    }
    return row(data);
  };
}

function catalogList(query: (args: Record<string, unknown>) => Promise<Record<string, unknown>>, book = parseBook): LibraryApi["list"] {
  return async (search, status, offset, limit = 30, options = {}) => {
    const result = await query({ search, status, offset, limit, sort: options.sort ?? "serial", needsInfo: options.needsInfo ?? false });
    const counts = row(result.counts);
    return {
      books: rows(result.books, book), total: integer(result.total),
      counts: { all: integer(counts.all), unverified: integer(counts.unverified), available: integer(counts.available), loaned: integer(counts.loaned), needsInfo: integer(counts.needsInfo),
        locationNeeded: counts.locationNeeded == null ? undefined : integer(counts.locationNeeded),
        recheck: counts.recheck == null ? undefined : integer(counts.recheck) },
    };
  };
}

export async function loadLibraryCatalogSource(client: SupabaseClient, scope: LibraryScope, active: () => boolean, onReadDenied?: () => void) {
  const call = scopedLibraryCall(client, scope, active, onReadDenied);
  const result = await call("portal_library_catalog_source_v1", {}, true);
  const enabled = bool(result.enabled);
  const inspectionProjectId = enabled && result.canInspect === true ? id(result.inspectionProjectId) : null;
  return { enabled, inspectionProjectId };
}

export function createLibraryReferenceApi(client: SupabaseClient, scope: LibraryScope, active: () => boolean, onReadDenied?: () => void): LibraryCatalogApi {
  const call = scopedLibraryCall(client, scope, active, onReadDenied);
  const read = (query: Record<string, unknown>) => call("portal_library_reference_v1", { p_query: query }, true);
  const referenceBook = (input: unknown) => parseBook({ ...row(input), note: "", recheckReason: null, recheckNote: null });
  return {
    list: catalogList(query => read({ kind: "list", ...query }), referenceBook),
    async book(bookId) {
      const result = await read({ kind: "book", id: bookId });
      const book = referenceBook(result.book);
      if (book.id !== bookId) return malformed();
      return { book, history: [] };
    },
    async inspectQR(qr, bookId) {
      const result = await call("portal_library_inspect_qr_v1", { p_qr: qr }, true);
      if (result.id !== bookId) return malformed();
      return { id: bookId, serial: integer(result.serial), bookNumber: optionalDisplayNumber(result.bookNumber),
        title: text(result.title), alreadyVerified: bool(result.alreadyVerified) };
    },
  };
}

export function createLibraryApi(client: SupabaseClient, scope: LibraryScope, active: () => boolean, onReadDenied?: () => void): LibraryApi {
  const call = scopedLibraryCall(client, scope, active, onReadDenied);
  const read = (query: Record<string, unknown>) => call("portal_library_read_v1", { p_query: query }, query.kind !== "borrowers");
  return {
    list: catalogList(query => call("portal_library_catalog_v1", { p_query: query }, true)),
    async labelBooks(ids) {
      const wanted = new Set(ids);
      if (!ids.length || ids.length > 100 || wanted.size !== ids.length || ids.some(value => !opsUUID(value))) {
        throw new LibraryError("invalid", "출력할 도서를 1권부터 100권까지 선택해 주세요.");
      }
      const r = await read({ kind: "labels", ids });
      const books = rows(r.books, parseBook);
      if (books.length !== ids.length || !books.every(book => book.verified && wanted.delete(book.id))) {
        throw new LibraryError("conflict", "선택한 책의 실물 확인 상태가 바뀌었습니다. 목록을 갱신한 뒤 다시 선택해 주세요.");
      }
      return books;
    },
    async book(bookId) {
      const result = parseDetail(await read({ kind: "book", id: bookId }));
      if (result.book.id !== bookId) return malformed();
      return result;
    },
    async bySerial(serial) {
      const bookNumber = parseLibraryBookNumber(String(serial));
      if (!bookNumber) throw new LibraryError("invalid", "도서 번호를 확인해 주세요.");
      const result = parseDetail(await read({ kind: "number", bookNumber }));
      return libraryBookNumber(result.book) === bookNumber ? result : malformed();
    },
    async numberSlot(value) {
      const bookNumber = parseLibraryBookNumber(value);
      if (!bookNumber) throw new LibraryError("invalid", "도서 번호를 확인해 주세요.");
      const result = await read({ kind: "numberSlot", bookNumber });
      if (result.bookNumber !== bookNumber) return malformed();
      if (result.occupant === null) return { bookNumber, occupant: null };
      const occupant = row(result.occupant);
      return { bookNumber, occupant: { id: id(occupant.id), title: text(occupant.title), revision: integer(occupant.revision) } };
    },
    async vacantNumbers(offset, limit) {
      const result = await read({ kind: "vacantNumbers", offset, limit });
      const numbers = rows(result.numbers, displayNumber);
      const total = integer(result.total);
      if (numbers.length > limit || numbers.length > total || new Set(numbers).size !== numbers.length) return malformed();
      return { numbers, total };
    },
    async reviewNumbers(serials) {
      const wanted = new Set(serials);
      if (!serials.length || serials.length > 1000 || wanted.size !== serials.length ||
          serials.some(number => !Number.isSafeInteger(number) || number < 1 || number > 2147483647)) {
        throw new LibraryError("invalid", "대조할 도서 번호를 확인해 주세요.");
      }
      const result = await call("portal_library_copy_number_review_v1", { p_serials: serials }, true);
      return rows(result.copies, value => {
        const copy = row(value), serial = integer(copy.serial);
        if (!wanted.delete(serial)) return malformed();
        return { serial, title: text(copy.title), barcode: optional(copy.barcode), verified: bool(copy.verified) };
      });
    },
    async shared(barcode) { return parseBooks(await read({ kind: "barcode", barcode })); },
    async walk(afterSerial, verification) {
      const r = await call("portal_library_walk_v1", {
        p_after_serial: afterSerial, p_request_id: verification?.requestId ?? null,
        p_command: verification ? { op: "verify", id: verification.id, revision: verification.revision,
          barcode: verification.barcode, allowShared: verification.allowShared } : null,
      }, !verification);
      if (r.book === null) return null;
      const next = parseBook(r.book);
      if (next.serial <= afterSerial || next.verified || next.loaned || next.barcode !== null) return malformed();
      return next;
    },
    async borrowers(search, offset, limit = 20) {
      const r = await read({ kind: "borrowers", search, offset, limit });
      return { borrowers: rows(r.borrowers, parseBorrower), total: integer(r.total) };
    },
    async borrowerLoans({ borrowerId, loanId }) {
      if (!opsUUID(borrowerId ?? loanId)) throw new LibraryError("invalid", "대여자나 대여 기록을 다시 선택해 주세요.");
      const result = await call("portal_library_borrower_loans_v1", { p_borrower_id: borrowerId ?? null, p_loan_id: loanId ?? null });
      const borrower = parseBorrower(result.borrower);
      const raw = row(result.counts);
      const counts = { total: integer(raw.total), returned: integer(raw.returned), current: integer(raw.current) };
      const loans = rows(result.loans, value => {
        const loan = row(value);
        return { loanId: id(loan.loanId), bookId: id(loan.bookId), bookNumber: displayNumber(loan.bookNumber), title: text(loan.title),
          loanedAt: timestamp(loan.loanedAt), dueDate: optionalDate(loan.dueDate),
          extendedAt: loan.extendedAt == null ? null : timestamp(loan.extendedAt) };
      });
      if (counts.current !== loans.length || counts.total !== counts.returned + counts.current ||
          new Set(loans.map(loan => loan.bookId)).size !== loans.length ||
          (borrowerId && borrower.id !== borrowerId.toLowerCase()) ||
          (loanId && !loans.some(loan => loan.loanId === loanId.toLowerCase()))) return malformed();
      return { borrower, counts, loans };
    },
    async resolveRecipient(token) {
      if (!opsUUID(token)) throw new LibraryError("invalid", "대여자 QR을 다시 읽어 주세요.");
      const r = await call("portal_inventory_resolve_v1", { p_kind: "recipient", p_value: token });
      const resolved = parseInventoryResolve(r, scope, { kind: "recipient", projectId: scope.projectId, value: token, legacy: false });
      return resolved.kind === "recipient" ? parseBorrower(resolved.recipient) : malformed();
    },
    async command(command, requestId = crypto.randomUUID()) {
      const r = await call("portal_library_command_v1", { p_request_id: requestId, p_command: command });
      return { id: id(r.id) };
    },
    async circulationReceipt(requestId) {
      if (!opsUUID(requestId)) throw new LibraryError("invalid", "확인할 대여·반납 처리 번호가 올바르지 않습니다.");
      const r = await call("portal_library_circulation_lookup_v1", { p_request_id: requestId });
      if (r.projectId !== scope.projectId.toLowerCase() || r.actorId !== scope.userId.toLowerCase() ||
          r.requestId !== requestId.toLowerCase()) return malformed();
      if (r.id === null && r.operation === null) return null;
      const operation = r.operation;
      if (operation !== "loan" && operation !== "return" && operation !== "correct_loan" && operation !== "correct_return" && operation !== "renew") {
        return malformed();
      }
      return { id: id(r.id), operation };
    },
  };
}
