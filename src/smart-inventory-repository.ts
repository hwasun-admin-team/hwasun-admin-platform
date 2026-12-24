import type { SupabaseClient } from "@supabase/supabase-js";
import { opsUUID } from "./operations-model";
import { InventoryValidationError, isPurposeCommand, parseInventoryCodeResolve, parseInventoryCommand, parseInventoryFieldSnapshot, parseInventoryReceipt, parseInventoryResolve, usesStockExpiries } from "./smart-inventory-model";
import { parseInventoryCode, parseInventoryScan } from "./inventory-field-model";
import type { InventoryCodeResolve } from "./inventory-field-types";
import type { InventoryCommand, InventoryReceipt, InventoryRepository, InventoryResolve, InventoryScope, InventorySnapshot } from "./smart-inventory-types";

export type InventoryCloudErrorCode = "access" | "conflict" | "invalid" | "unavailable" | "indeterminate";
export class InventoryCloudError extends Error {
  constructor(readonly code: InventoryCloudErrorCode, message: string, readonly mayHaveCommitted = false) { super(message); this.name = "InventoryCloudError"; }
}
type Context = InventoryScope & { generation: number; actorCheck: "server" | "scan-session" };
const same = (left: InventoryScope | null, right: InventoryScope) => !!left && left.userId === right.userId && left.projectId === right.projectId;

// Match the SQLSTATE and the complete server message. Other backend details stay private.
const inventoryErrors = new Map<string, string>([
  ["40001:inventory alert trash expired", "3일이 지난 알림은 복원할 수 없습니다. 공동 원장을 새로고침하세요."],
  ["40001:inventory shortage alert conflict", "부족 알림이나 재고가 변경됐습니다. 공동 원장을 새로고침하고 다시 선택하세요."],
  ["23514:inventory trash outstanding loan", "대여 중인 물품은 반납 처리 후 삭제하세요."],
  ["23514:inventory trash open order", "진행 중인 발주를 먼저 마친 뒤 삭제하세요."],
  ["40001:inventory trash conflict", "물품 상태가 바뀌었습니다. 공동 원장을 새로고침하고 다시 선택하세요."],
  ["40001:inventory trash expired", "3일이 지나 복원할 수 없습니다. 휴지통을 다시 확인하세요."],
  ["23514:inventory item in trash", "삭제된 물품입니다. 공동 원장을 새로고침하세요."],
  ["40001:inventory purpose identity conflict", "이미 등록된 용도인지 확인하고 다른 이름을 입력하세요."],
  ["40001:inventory purpose selection changed", "선택한 용도 또는 물품 상태가 변경됐습니다. 목록을 새로고침하고 다시 선택하세요."],
  ["40001:inventory quick item unavailable", "간단 등록 상태가 변경됐습니다. 목록을 새로고침하고 정식 등록 여부를 확인하세요."],
  ["23514:inventory roster recipient unavailable", "수령인 명단이 변경됐습니다. 원장을 새로고침하고 현재 명단에서 수령인을 다시 선택하세요."],
  ["23514:correction item unavailable", "정정할 물품이 보관 처리되었거나 이 원장에 없습니다. 사용 중인 물품을 선택하세요."],
  ["22023:inventory correction has no changes", "기존 전표와 변경 내용이 같습니다. 물품·수량·단가 또는 수령인을 확인하세요."],
  ["23514:invalid stock or loan balance", "변경 후 보유 수량이 음수가 되거나 해당 수령인의 대여·반납 수량이 맞지 않습니다. 연결된 입출고 기록을 확인하세요."],
  ["23514:inventory order receipt exceeds ordered quantity", "입고 수량이 발주 잔량을 초과합니다. 발주 상세에서 입고 내역과 남은 수량을 확인하세요."],
  ["23514:inventory order packaging or unit mismatch", "현재 물품의 포장 규격이나 단위가 발주 당시와 다릅니다. 발주 상세에서 규격과 단위를 대조하세요."],
  ["23514:inventory order receipt identity or item mismatch", "입고 전표와 발주 물품이 일치하지 않습니다. 발주 상세에서 입고할 물품을 다시 선택하세요."],
  ["23514:inventory order receipt terms are immutable", "이미 입고한 전표의 발주 정보는 보존됩니다. 수량은 최근 입출고에서 정정하세요."],
  ["40001:inventory order is not current and sealed", "발주 상태가 변경됐습니다. 발주 목록을 새로고침한 뒤 입고할 발주를 다시 선택하세요."],
  ["40001:order receipt balance changed", "입고 수량이 변경됐습니다. 발주 상세에서 최신 잔량을 확인한 뒤 종결하세요."],
  ["40001:close the outstanding order first", "이 물품에 미입고 잔량이 있습니다. 기존 발주의 입고를 마치거나 잔량을 종결한 뒤 새 발주를 등록하세요."],
  ["40001:order no longer current", "처리 대상 발주가 변경됐습니다. 발주 목록을 새로고침하고 현재 발주를 확인하세요."],
  ["40001:only current order terms can be sealed", "발주 내용이 변경됐습니다. 발주 상세에서 최신 물품과 수량을 확인하고 입고를 다시 시작하세요."],
  ["40001:sealed order cannot be edited", "입고를 시작한 발주의 내용은 확정됐습니다. 추가 발주가 필요하면 기존 발주의 입고를 마치거나 잔량을 종결하세요."],
  ["40001:closed order cannot be reused", "이미 종결한 발주입니다. 추가 주문은 새 발주로 등록하세요."],
  ["40001:received order cannot be edited or reused", "입고 이력이 있는 발주입니다. 전표 수량은 최근 입출고에서 정정하고 추가 주문은 새 발주로 등록하세요."],
]);

/** Private rows are obtained only through actor-verified, project-scoped RPCs. */
export class SupabaseSmartInventoryRepository implements InventoryRepository {
  private generation = 0;
  private selected: InventoryScope | null = null;
  private actor: string | null = null;
  private disposed = false;
  private readonly unsubscribeAuth: () => void;

  constructor(private readonly client: SupabaseClient) {
    const { data } = client.auth.onAuthStateChange((event, session) => {
      const next = session?.user.id.toLowerCase() ?? "";
      if (event === "SIGNED_OUT" || this.actor !== null && this.actor !== next) this.invalidate();
      this.actor = next;
    });
    this.unsubscribeAuth = () => data.subscription.unsubscribe();
  }
  invalidate() {
    this.generation++;
    this.selected = null;
  }
  dispose() { if (!this.disposed) { this.invalidate(); this.disposed = true; this.unsubscribeAuth(); } }
  private current(context: Context, mayHaveCommitted = false) {
    if (this.disposed || context.generation !== this.generation || !same(this.selected, context) || this.actor !== null && context.userId !== this.actor) throw new InventoryCloudError("access", "계정이나 프로젝트가 바뀌어 물품 요청을 닫았습니다.", mayHaveCommitted);
  }
  private async verify(context: Context, mayHaveCommitted = false) {
    this.current(context, mayHaveCommitted);
    let result;
    try {
      if (context.actorCheck === "scan-session") {
        // The resolver authorizes the signed request in SQL. Check the local session
        // around it to discard a scan if the browser switches accounts in flight.
        const { data, error } = await this.client.auth.getSession();
        result = { data: { user: data.session?.user }, error };
      } else {
        result = await this.client.auth.getUser();
      }
    }
    catch { this.current(context, mayHaveCommitted); throw new InventoryCloudError(mayHaveCommitted ? "indeterminate" : "unavailable", "로그인 상태를 확인하지 못했습니다. 입력은 유지했습니다.", mayHaveCommitted); }
    this.current(context, mayHaveCommitted);
    if (result.error || !result.data.user || result.data.user.id.toLowerCase() !== context.userId) {
      if (result.error && result.error.status !== 401 && result.error.status !== 403 && result.error.name !== "AuthSessionMissingError") throw new InventoryCloudError(mayHaveCommitted ? "indeterminate" : "unavailable", "로그인 확인 연결이 중단되었습니다. 같은 입력으로 다시 확인하세요.", mayHaveCommitted);
      this.invalidate();
      throw new InventoryCloudError("access", "로그인한 계정과 프로젝트를 다시 확인하세요.", mayHaveCommitted);
    }
    this.actor = context.userId;
  }
  private async context(input: InventoryScope, actorCheck: Context["actorCheck"] = "server"): Promise<Context> {
    if (this.disposed || !input || !opsUUID(input.userId) || !opsUUID(input.projectId)) throw new InventoryCloudError("access", "로그인과 프로젝트 참여를 먼저 확인하세요.");
    const scope = { userId: input.userId.toLowerCase(), projectId: input.projectId.toLowerCase() };
    if (!same(this.selected, scope)) { this.invalidate(); this.selected = scope; }
    const context = { ...scope, generation: this.generation, actorCheck };
    await this.verify(context);
    return context;
  }
  private remoteError(error: unknown, mutation: boolean): never {
    const value = error && typeof error === "object" ? error as Record<string, unknown> : {};
    const code = String(value.code ?? value.status ?? value.statusCode ?? "");
    if (["42501", "PGRST301", "PGRST302", "PGRST303", "401", "403"].includes(code)) throw new InventoryCloudError("access", "이 프로젝트의 물품·수령인 업무 권한을 다시 확인하세요.");
    const batchLine = mutation && typeof value.details === "string" ? /^inventory dispatch batch line (\d{1,3})$/.exec(value.details)?.[1] : undefined;
    const prefix = batchLine ? "배부 " + batchLine + "번째 행 · " : "";
    const detailMessage = mutation && typeof value.message === "string" && inventoryErrors.get(code + ":" + value.message);
    if (detailMessage) throw new InventoryCloudError(code === "40001" ? "conflict" : "invalid", prefix + detailMessage);
    if (["40001", "23505", "409"].includes(code)) throw new InventoryCloudError("conflict", prefix + "다른 작업자가 변경했습니다. 최신 수량과 처리 이력을 확인한 뒤 다시 진행하세요.");
    if (["22023", "22007", "22P02", "23514", "23503", "23502", "P0002"].includes(code)) {
      if (batchLine) throw new InventoryCloudError("invalid", prefix + "배부 수량과 보유 수량, 수령인 상태를 확인하세요. 이번 배부는 모두 취소됐습니다.");
      throw new InventoryCloudError("invalid", "입력값·보유 수량·수령인 상태와 QR을 확인하세요. 이미 취소됐거나 사용할 수 없는 자료일 수 있습니다.");
    }
    throw new InventoryCloudError(mutation ? "indeterminate" : "unavailable", mutation ? "저장 결과를 확인하지 못했습니다. 같은 요청으로 처리 여부를 다시 확인하세요." : "공동 물품 대장을 불러오지 못했습니다. 연결을 확인한 뒤 다시 조회하세요.", mutation);
  }
  private async rpc(context: Context, name: string, extra: Record<string, unknown>, mutation = false): Promise<unknown> {
    this.current(context);
    let result;
    try { result = await this.client.rpc(name, { p_project_id: context.projectId, p_expected_actor_id: context.userId, ...extra }); }
    catch { this.current(context, mutation); this.remoteError(null, mutation); }
    this.current(context, mutation);
    if (name === "portal_inventory_field_read_v1" && extra.p_include_catalog === true && result.error?.code === "PGRST202") {
      if (extra.p_include_alert_trash) {
        const { p_include_alert_trash: _, ...priorProjection } = extra;
        return this.rpc(context, name, priorProjection);
      }
      if (extra.p_include_item_trash) {
        const { p_include_item_trash: _, ...priorProjection } = extra;
        return this.rpc(context, name, priorProjection);
      }
      if (extra.p_include_shortage_alerts) {
        const { p_include_shortage_alerts: _, ...priorProjection } = extra;
        return this.rpc(context, name, priorProjection);
      }
      if (extra.p_include_dispatch_batch) {
        const { p_include_dispatch_batch: _, ...priorProjection } = extra;
        return this.rpc(context, name, priorProjection);
      }
      if (extra.p_include_receiving_revocations) {
        const { p_include_receiving_revocations: _, ...priorProjection } = extra;
        return this.rpc(context, name, priorProjection);
      }
      if (extra.p_include_receiving) {
        const { p_include_receiving: _, ...priorProjection } = extra;
        return this.rpc(context, name, priorProjection);
      }
      if (extra.p_include_item_purposes) {
        const { p_include_item_purposes: _, ...priorProjection } = extra;
        return this.rpc(context, name, priorProjection);
      }
      if (extra.p_include_actor_labels) {
        const { p_include_actor_labels: _, ...priorProjection } = extra;
        return this.rpc(context, name, priorProjection);
      }
      if (extra.p_include_audit_methods) return this.rpc(context, name, { p_include_catalog: true, p_include_closed_orders: true, p_include_category_moves: true, p_include_stock_expiries: true });
      if (extra.p_include_stock_expiries) return this.rpc(context, name, { p_include_catalog: true, p_include_closed_orders: true, p_include_category_moves: true });
      if (extra.p_include_category_moves) return this.rpc(context, name, { p_include_catalog: true, p_include_closed_orders: true });
      return this.rpc(context, name, extra.p_include_closed_orders ? { p_include_catalog: true } : {});
    }
    if (result.error) this.remoteError(result.error, mutation);
    await this.verify(context, mutation);
    return result.data;
  }
  async read(input: InventoryScope): Promise<InventorySnapshot> {
    const context = await this.context({ ...input });
    const result = await this.rpc(context, "portal_inventory_field_read_v1", { p_include_catalog: true, p_include_closed_orders: true, p_include_category_moves: true, p_include_stock_expiries: true, p_include_audit_methods: true, p_include_actor_labels: true, p_include_item_purposes: true, p_include_receiving: true, p_include_receiving_revocations: true, p_include_dispatch_batch: true, p_include_shortage_alerts: true, p_include_item_trash: true, p_include_alert_trash: true });
    try { return parseInventoryFieldSnapshot(result, context); }
    catch { throw new InventoryCloudError("unavailable", "공동 물품 대장의 응답을 확인하지 못했습니다. 다시 조회하세요."); }
  }
  async lookupDispatch(input: InventoryScope, requestId: string) {
    if (!opsUUID(requestId)) throw new InventoryCloudError("invalid", "배부 요청 번호를 확인하세요.");
    const request = requestId.toLowerCase(), context = await this.context({ ...input });
    const raw = await this.rpc(context, "portal_inventory_dispatch_lookup_v1", { p_request_id: request });
    const result = raw as Record<string, unknown> | null;
    if (!result || typeof result !== "object" || Object.keys(result).length !== 4 ||
        result.projectId !== context.projectId || result.actorId !== context.userId || result.requestId !== request ||
        !(result.movementId === null || opsUUID(result.movementId))) {
      throw new InventoryCloudError("unavailable", "이 계정의 배부 요청과 조회 결과가 일치하지 않습니다.");
    }
    return { requestId: request, movementId: result.movementId };
  }
  async command(input: InventoryScope, requestId: string, value: InventoryCommand): Promise<InventoryReceipt> {
    let command: InventoryCommand, request: string;
    try {
      if (!opsUUID(requestId)) throw new InventoryValidationError();
      request = requestId.toLowerCase(); command = parseInventoryCommand(value);
      if (command.type === "saveLabel" && command.value !== null) parseInventoryScan(command.value, input.projectId, "item");
      if (command.type === "quickReceive") for (const line of command.lines) {
        const scan = parseInventoryScan(line.code, input.projectId, "item");
        if (!("code" in scan) && scan.value !== line.itemId) throw new InventoryValidationError("물품 QR과 선택한 입고 물품이 일치하지 않습니다.");
      }
    }
    catch (error) { throw new InventoryCloudError("invalid", error instanceof Error ? error.message : "물품 입력을 확인하세요."); }
    // The command is cloned and normalized before the first authentication await.
    const context = await this.context({ ...input });
    const field = "expectedInventoryRevision" in command || ["inspect", "saveLabel", "revokeLabel", "quickReceive", "saveReorderIntent"].includes(command.type);
    const rpcName = command.type === "trashItems" || command.type === "restoreItems" ? "portal_inventory_trash_command_v1" :
      command.type === "setShortageAlert" ? "portal_inventory_shortage_alert_command_v1" : command.type === "dispatchBatch" ? "portal_inventory_dispatch_batch_command_v1" : isPurposeCommand(command) ? "portal_inventory_purpose_command_v1" : usesStockExpiries(command) ? "portal_inventory_expiry_command_v1" : field ? "portal_inventory_field_command_v1" : "portal_inventory_command_v1";
    const result = await this.rpc(context, rpcName, { p_request_id: request, p_command: command }, true);
    try { return parseInventoryReceipt(result, context, request, command); }
    catch { throw new InventoryCloudError("indeterminate", "저장 응답과 원래 요청의 연결을 확인하지 못했습니다. 같은 요청으로 다시 확인하세요.", true); }
  }
  async resolve(input: InventoryScope, kind: "item" | "recipient", value: string): Promise<InventoryResolve> {
    if (!["item", "recipient"].includes(kind) || !opsUUID(value)) throw new InventoryCloudError("invalid", "올바른 물품·수령인 QR을 사용하세요.");
    const scope = { ...input }, target = value.toLowerCase();
    const context = await this.context(scope);
    const result = await this.rpc(context, "portal_inventory_resolve_v1", { p_kind: kind, p_value: target });
    try { return parseInventoryResolve(result, context, { kind, projectId: context.projectId, value: target, legacy: false }); }
    catch { throw new InventoryCloudError("unavailable", "QR과 조회한 물품·수령인 정보가 일치하지 않습니다. 다시 확인하세요."); }
  }
  /** Compatibility helper for callers that already hold a complete QR string. */
  async resolveQR(scope: InventoryScope, value: string): Promise<InventoryResolve> {
    const qr = parseInventoryScan(value, scope.projectId);
    if ("code" in qr) {
      const result = await this.lookupCode(scope, value);
      if (result.kind === "unregistered") throw new InventoryCloudError("invalid", "등록되지 않은 물품 코드입니다. 간단추가에서 확인하세요.");
      const { code: _code, ...item } = result;
      return item;
    }
    return this.resolve(scope, qr.kind, qr.value);
  }
  async lookupCode(input: InventoryScope, value: string): Promise<InventoryCodeResolve> {
    let code: string;
    try { code = parseInventoryCode(value); parseInventoryScan(code, input.projectId, "item"); }
    catch (error) { throw new InventoryCloudError("invalid", error instanceof Error ? error.message : "물품 코드를 확인하세요."); }
    const context = await this.context({ ...input }, "scan-session");
    const result = await this.rpc(context, "portal_inventory_code_resolve_v1", { p_code: code });
    try { return parseInventoryCodeResolve(result, context, code); }
    catch { throw new InventoryCloudError("unavailable", "코드와 조회한 물품 정보가 일치하지 않습니다. 다시 확인하세요."); }
  }

}

export { SupabaseSmartInventoryRepository as SupabaseInventoryRepository };
