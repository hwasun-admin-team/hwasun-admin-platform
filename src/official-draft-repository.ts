import type { SupabaseClient } from "@supabase/supabase-js";
import {
  parseOfficialDraft,
  parseOfficialDraftData,
  type DraftScope,
  type OfficialDraft,
  type OfficialDraftData,
} from "./official-draft-model";
export type OfficialCommand =
  | {
      type: "save";
      id: string;
      expectedRevision: number;
      data: OfficialDraftData;
    }
  | { type: "issue"; id: string; expectedRevision: number };
export type OfficialCounter = {
  team: "education" | "administration";
  year: number;
  lastValue: number;
  revision: number;
};
export type OfficialSnapshot = {
  documents: OfficialDraft[];
  counters: OfficialCounter[];
  canConfigure: boolean;
};
export class OfficialDraftError extends Error {
  constructor(
    readonly code:
      | "access"
      | "conflict"
      | "unavailable"
      | "uncertain"
      | "invalid",
    message: string,
  ) {
    super(message);
  }
}
export interface OfficialDraftRepository {
  read(scope: DraftScope): Promise<OfficialSnapshot>;
  execute(
    scope: DraftScope,
    requestId: string,
    command: OfficialCommand,
  ): Promise<OfficialDraft>;
  configure(
    scope: DraftScope,
    requestId: string,
    counter: OfficialCounter,
    reason: string,
  ): Promise<void>;
  invalidate(): void;
}
export class SupabaseOfficialDraftRepository
  implements OfficialDraftRepository
{
  private generation = 0;
  constructor(private client: SupabaseClient) {}
  invalidate() {
    this.generation++;
  }
  private async rpc(
    scope: DraftScope,
    name: string,
    extra: Record<string, unknown>,
    write = false,
  ): Promise<unknown> {
    const token = this.generation;
    const verify = async () => {
      let user;
      try {
        user = await this.client.auth.getUser();
      } catch {
        throw new OfficialDraftError(
          write ? "uncertain" : "unavailable",
          "로그인 확인 연결이 중단되었습니다. 입력을 유지했습니다.",
        );
      }
      if (
        token !== this.generation ||
        user.error ||
        user.data.user?.id !== scope.userId
      )
        throw new OfficialDraftError(
          "access",
          "계정·프로젝트 권한을 다시 확인해 주세요.",
        );
    };
    await verify();
    let result;
    try {
      result = await this.client.rpc(name, {
        p_project_id: scope.projectId,
        p_expected_actor_id: scope.userId,
        ...extra,
      });
    } catch {
      throw new OfficialDraftError(
        write ? "uncertain" : "unavailable",
        write
          ? "저장 결과가 미확인입니다. 같은 요청으로 다시 확인하세요."
          : "기안 문서 목록을 확인하지 못했습니다.",
      );
    }
    if (token !== this.generation)
      throw new OfficialDraftError(
        "access",
        "계정 또는 프로젝트가 바뀌어 자료를 닫았습니다.",
      );
    if (result.error) {
      const code = result.error.code;
      throw new OfficialDraftError(
        ["42501", "PGRST301", "PGRST302"].includes(code)
          ? "access"
          : code === "40001"
            ? "conflict"
            : code === "22023"
              ? "invalid"
              : write && !["PGRST202", "42883", "57014"].includes(code)
                ? "uncertain"
                : "unavailable",
        code === "40001"
          ? "다른 저장본과 충돌했습니다. 최신 문서를 다시 읽고 별도 복사본으로 보관해 주세요."
          : ["PGRST202", "42883"].includes(code)
            ? "기안 공동 저장·문서번호 발급 기능의 서버 적용을 기다리고 있습니다. 이 창의 작성·복사·파일 보관은 이용할 수 있습니다."
            : "기안 저장·조회 결과를 확인하지 못했습니다. 입력은 유지했습니다.",
      );
    }
    await verify();
    return result.data;
  }
  async read(scope: DraftScope): Promise<OfficialSnapshot> {
    const v = (await this.rpc(
      scope,
      "portal_official_draft_read",
      {},
    )) as Record<string, unknown>;
    if (
      !v ||
      typeof v !== "object" ||
      !Array.isArray(v.documents) ||
      !Array.isArray(v.counters) ||
      typeof v.canConfigure !== "boolean" ||
      v.projectId !== scope.projectId ||
      v.contractVersion !== "official-draft-1"
    )
      throw new OfficialDraftError(
        "unavailable",
        "기안 목록 응답의 형식을 확인하지 못했습니다.",
      );
    const counters = v.counters as OfficialCounter[];
    if (
      counters.some(
        (c) =>
          !["education", "administration"].includes(c.team) ||
          !Number.isInteger(c.year) ||
          c.year < 1900 ||
          c.year > 2200 ||
          !Number.isSafeInteger(c.lastValue) ||
          c.lastValue < 0 ||
          !Number.isInteger(c.revision) ||
          c.revision < 1,
      )
    )
      throw new OfficialDraftError(
        "unavailable",
        "문서대장 번호 응답을 확인하지 못했습니다.",
      );
    return {
      documents: v.documents.map(parseOfficialDraft),
      counters,
      canConfigure: v.canConfigure,
    };
  }
  async configure(
    scope: DraftScope,
    requestId: string,
    counter: OfficialCounter,
    reason: string,
  ): Promise<void> {
    await this.rpc(
      scope,
      "portal_official_draft_command",
      {
        p_request_id: requestId,
        p_command: {
          type: "configureCounter",
          team: counter.team,
          year: counter.year,
          lastValue: counter.lastValue,
          expectedRevision: counter.revision,
          reason,
        },
      },
      true,
    );
  }
  async execute(
    scope: DraftScope,
    requestId: string,
    command: OfficialCommand,
  ): Promise<OfficialDraft> {
    if (command.type === "save") parseOfficialDraftData(command.data);
    const result = await this.rpc(
      scope,
      "portal_official_draft_command",
      { p_request_id: requestId, p_command: command },
      true,
    );
    try {
      return parseOfficialDraft(result);
    } catch {
      throw new OfficialDraftError(
        "uncertain",
        "저장 응답을 확인하지 못했습니다. 같은 요청으로 결과를 다시 확인하세요.",
      );
    }
  }
}
