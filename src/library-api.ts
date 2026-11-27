import type { SupabaseClient } from "@supabase/supabase-js";
import { opsUUID } from "./operations-model";
import { parseInventoryResolve } from "./smart-inventory-model";
import { validLibraryClassification } from "./library-label-layout";

export type LibraryStatus = "all" | "unverified" | "available" | "loaned" | "verified";
export type LibrarySort = "serial" | "status";
export type LibraryBook = {
  id: string; serial: number; title: string; author: string; publisher: string; note: string;
  barcode: string | null; verified: boolean; loaned: boolean; revision: number; quick: boolean; needsInfo: boolean; manuallyAdded: boolean;
  classificationCode?: number | null;
};
type BookSelection = "qr" | "ledger";
export type LibraryHistory = { id: string; borrowerName: string | null; loanedAt: string; returnedAt: string | null; bookSelection: BookSelection | null };
export type LibraryBorrower = { id: string; name: string; institutionNumber: string };
export type LibraryCounts = Record<"all" | "unverified" | "available" | "loaned" | "needsInfo", number>;
export type LibraryList = { books: LibraryBook[]; total: number; counts: LibraryCounts };
type Target = { id: string; revision: number };
export type LibraryVerification = Target & { barcode: string; allowShared: boolean; requestId: string };
export type LibraryCommand =
  | { op: "verify"; barcode: string; allowShared: boolean } & Target
  | { op: "create"; title: string; barcode: string; allowShared: boolean }
  | { op: "edit"; title: string; author: string; publisher: string; note: string; classificationCode?: number | null } & Target
  | { op: "loan"; bookSelection: BookSelection } & Target & ({ borrowerId: string; recipientToken?: never } | { recipientToken: string; borrowerId?: never })
  | { op: "return" | "unverify" | "delete" } & Target;
export interface LibraryApi {
  list(search: string, status: LibraryStatus, offset: number, limit?: number, options?: {sort?: LibrarySort; needsInfo?: boolean}): Promise<LibraryList>;
  labelBooks(ids: string[]): Promise<LibraryBook[]>;
  book(id: string): Promise<{ book: LibraryBook; history: LibraryHistory[] }>;
  shared(barcode: string): Promise<{ books: LibraryBook[]; total: number }>;
  walk(afterSerial: number, verification?: LibraryVerification): Promise<LibraryBook | null>;
  borrowers(search: string, offset: number, limit?: number): Promise<{ borrowers: LibraryBorrower[]; total: number }>;
  resolveRecipient(token: string): Promise<LibraryBorrower>;
  command(command: LibraryCommand, requestId?: string): Promise<{ id: string }>;
}
type LibraryInspection = { id: string; serial: number; title: string; alreadyVerified: boolean };
export type LibraryCatalogApi = Pick<LibraryApi, "list" | "book"> & {
  inspectQR(qr: string, bookId: string): Promise<LibraryInspection>;
};
type LibraryScope = { projectId: string; userId: string };
export class LibraryError extends Error {
  constructor(readonly code: "shared_barcode" | "conflict" | "access" | "invalid" | "unavailable", message: string) { super(message); }
}
const libraryErrors = new Map<string, [LibraryError["code"], string]>([
  ["library_invalid_classification", ["invalid", "도서 분류번호를 확인해 주세요."]],
  ["library_shared_barcode", ["shared_barcode", "같은 바코드를 쓰는 책이 있습니다. 복본인지 확인해 주세요."]],
  ["library_book_already_verified", ["conflict", "이미 실물 확인을 마친 책입니다. 도서대장을 갱신해 주세요."]],
  ["library_book_unverified", ["invalid", "실물 미확인 도서입니다. 도서대장에서 먼저 바코드를 대조해 주세요."]],
  ["library_book_on_loan", ["conflict", "현재 대출 중인 도서입니다. 반납한 뒤 다시 진행해 주세요."]],
  ["library_no_open_loan", ["conflict", "현재 반납할 대출 기록이 없습니다. 도서 상태를 다시 확인해 주세요."]],
  ["library_borrower_unavailable", ["invalid", "현재 명부에서 대출자를 확인할 수 없습니다. 이름을 다시 찾거나 수령인 QR을 다시 읽어 주세요."]],
  ["library_borrower_permission_required", ["access", "대출자 명부를 보려면 교육생 열람 권한이 필요합니다."]],
  ["library_labels_unavailable", ["conflict", "선택한 책의 실물 확인 상태가 바뀌었습니다. 목록을 갱신한 뒤 다시 선택해 주세요."]],
  ["library_book_unavailable", ["invalid", "현재 도서대장에서 이 책을 찾을 수 없습니다."]],
  ["library_original_book", ["invalid", "기존 대장에서 가져온 도서는 삭제할 수 없습니다."]],
  ["library_delete_permission_required", ["access", "추가한 도서를 삭제하려면 물품 삭제 권한이 필요합니다."]],
  ["library_revision_conflict", ["conflict", "다른 담당자가 도서 정보를 변경했습니다. 최신 상태를 확인해 주세요."]],
  ["library_walk_target_changed", ["conflict", "선택한 연번과 도서 정보가 일치하지 않습니다. 대장에서 다시 선택해 주세요."]],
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
function parseBook(input: unknown): LibraryBook {
  const b = row(input);
  const code = b.classificationCode;
  if (code != null && !validLibraryClassification(code)) return malformed();
  return { id: id(b.id), serial: integer(b.serial), title: text(b.title), author: text(b.author), publisher: text(b.publisher), note: text(b.note), barcode: optional(b.barcode), verified: bool(b.verified), loaned: bool(b.loaned), revision: integer(b.revision), quick: bool(b.quick), needsInfo: bool(b.needsInfo), manuallyAdded: bool(b.manuallyAdded), classificationCode: code ?? null };
}
function timestamp(input: unknown) {
  const value = text(input);
  if (!Number.isFinite(Date.parse(value))) return malformed();
  return value;
}
function parseHistory(input: unknown): LibraryHistory {
  const h = row(input);
  const bookSelection = h.bookSelection ?? null;
  if (bookSelection !== null && bookSelection !== "qr" && bookSelection !== "ledger") return malformed();
  return { id: id(h.id), borrowerName: optional(h.borrowerName), loanedAt: timestamp(h.loanedAt),
    returnedAt: h.returnedAt === null ? null : timestamp(h.returnedAt), bookSelection };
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
      if (error.code === "22023" || error.code === "23514" || error.code === "P0002") throw new LibraryError("invalid", "입력한 내용과 도서·대출자의 현재 상태를 다시 확인해 주세요.");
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
      counts: { all: integer(counts.all), unverified: integer(counts.unverified), available: integer(counts.available), loaned: integer(counts.loaned), needsInfo: integer(counts.needsInfo) },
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
  const referenceBook = (input: unknown) => parseBook({ ...row(input), note: "" });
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
      return { id: bookId, serial: integer(result.serial), title: text(result.title), alreadyVerified: bool(result.alreadyVerified) };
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
      const r = await read({ kind: "book", id: bookId });
      const book = parseBook(r.book);
      if (book.id !== bookId) return malformed();
      return { book, history: rows(r.history, parseHistory) };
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
    async resolveRecipient(token) {
      if (!opsUUID(token)) throw new LibraryError("invalid", "수령인 QR을 다시 읽어 주세요.");
      const r = await call("portal_inventory_resolve_v1", { p_kind: "recipient", p_value: token });
      const resolved = parseInventoryResolve(r, scope, { kind: "recipient", projectId: scope.projectId, value: token, legacy: false });
      return resolved.kind === "recipient" ? parseBorrower(resolved.recipient) : malformed();
    },
    async command(command, requestId = crypto.randomUUID()) {
      const r = await call("portal_library_command_v1", { p_request_id: requestId, p_command: command });
      return { id: id(r.id) };
    },
  };
}
