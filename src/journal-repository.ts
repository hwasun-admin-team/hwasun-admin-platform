import type { SupabaseClient } from "@supabase/supabase-js";
import type { JournalCommand, JournalSnapshot } from "./journal-model";

export type JournalScope = { client: SupabaseClient; userId: string; projectId: string; instructorId?: string | null; overviewOnly?: boolean; flexOnly?: boolean };
export const journalBucket = "portal-journal-photos";
export class JournalError extends Error {
  constructor(readonly kind: "denied" | "missing" | "conflict" | "input" | "offline", message: string) { super(message); }
}
function rejected(error: { code?: string; message?: string }): never {
  switch (error.code) {
    case "42501": case "PGRST301": case "PGRST303":
      throw new JournalError("denied", "로그인과 담당 수업 권한을 다시 확인해 주세요.");
    case "40001": case "23505":
      throw new JournalError("conflict", "다른 곳에서 일지나 배정이 바뀌었습니다. 입력 내용을 복사한 뒤 새로 불러오세요.");
    case "PGRST202": case "42883":
      throw new JournalError("missing", "교육일지 저장 기능을 준비 중입니다. 관리자에게 문의해 주세요.");
    case "22023":
      if (error.message?.includes("duplicate_date")) throw new JournalError("input","같은 수업일의 다른 회차가 있습니다. 새로 불러와 날짜를 확인하세요.");
      throw new JournalError("input", error.message?.includes("date") ? "수업일이 된 강의부터 작성할 수 있습니다."
        : error.message?.includes("photo") ? "사진을 다시 선택하고 저장해 주세요." : "주제와 교육 내용의 길이, 줄 수를 확인해 주세요.");
    default: throw new JournalError("offline", "서버 응답을 확인할 수 없습니다. 연결 후 다시 시도해 주세요.");
  }
}
export class JournalRepository {
  constructor(readonly scope: JournalScope) {}
  private get params() { return { p_project_id: this.scope.projectId, p_expected_actor_id: this.scope.userId }; }

  private checked(value: JournalSnapshot | null): JournalSnapshot {
    if (!value || value.actorId !== this.scope.userId || value.projectId !== this.scope.projectId ||
        !Array.isArray(value.programs) || !Array.isArray(value.journals) || !Array.isArray(value.instructors)) {
      return rejected({code:"42501"});
    }
    if (!!value.overviewOnly !== !!this.scope.overviewOnly) return rejected({code:"42501"});
    if (value.overviewOnly) {
      if (this.scope.instructorId !== undefined || value.canManage || value.canApprove || value.canReview ||
          value.canAssignManagers || value.managers?.length || value.programs.some(p => p.canWrite) ||
          value.journals.some(r => "photos" in r || "content" in r || "topic" in r || "reason" in r)) {
        return rejected({code:"42501"});
      }
      return value;
    }
    // Even within the same project, a stale roster link must never populate
    // another teacher's editor. The server checks the live assignment too.
    const instructor = this.scope.instructorId;
    if (instructor !== undefined && (!instructor || "instructorId" in value && value.instructorId !== instructor ||
        value.canManage || value.canReview || value.canApprove || value.canAssignManagers || value.managers?.length ||
        value.instructors.some(i => i?.managerId || i?.managerName) ||
        value.programs.some(p => p?.instructorId !== instructor) || value.instructors.some(i => i?.id !== instructor))) {
      return rejected({code:"42501"});
    }
    // Check each authorized course/instructor pair once, even for a full
    // institution snapshot. Reject a malformed pair before using its photos.
    const assignments = new Set(value.programs.filter(p => p.instructorId)
      .map(p => JSON.stringify([p.id,p.instructorId])));
    for (const record of value.journals) {
      if (!record.instructorId || !assignments.has(JSON.stringify([record.programId,record.instructorId])) ||
          !Array.isArray(record.photos) || record.photos.length !== 2 || record.photos.some(photo => photo !== null &&
            (!photo.startsWith(`${value.projectId}/${record.programId}/${record.instructorId}/${record.session}/`) ||
             !/^[a-f0-9-]+\/[a-f0-9-]+\/[a-f0-9-]+\/\d+\/[a-f0-9-]+\/[a-f0-9-]+\.jpg$/i.test(photo)))) {
        return rejected({code:"42501"});
      }
    }
    return value;
  }
  async read() {
    if (this.scope.flexOnly) return rejected({code:"42501"});
    const { data, error } = await this.scope.client.rpc(
      this.scope.overviewOnly ? "portal_journal_overview" : "portal_journal_snapshot", this.params);
    if (error) rejected(error);
    return this.checked(data);
  }
  async assignManager(instructorId: string, managerId: string | null, revision: number) {
    if (this.scope.flexOnly || this.scope.overviewOnly || this.scope.instructorId !== undefined) return rejected({code:"42501"});
    const {data,error} = await this.scope.client.rpc("portal_journal_assign_manager", {
      ...this.params, p_instructor_id: instructorId, p_manager_id: managerId, p_expected_revision: revision,
    });
    if (error?.code === "40001") throw new JournalError("conflict","담당자가 다른 곳에서 변경됐습니다. 창을 닫고 새로 불러온 뒤 확인해 주세요.");
    if (error?.code === "42501") throw new JournalError("denied","강사 또는 담당자의 권한이 변경됐습니다. 명부를 다시 불러와 주세요.");
    if (error) rejected(error);
    const result = this.checked(data);
    const teacher = result.instructors.find(i => i.id === instructorId);
    if (!result.canAssignManagers || !teacher || teacher.managerId !== managerId ||
        teacher.managerUnavailable || (teacher.managerRevision ?? 0) <= revision)
      throw new JournalError("conflict","저장 결과를 확인할 수 없습니다. 명부를 다시 불러와 주세요.");
    return result;
  }
  async write(command: JournalCommand, requestId: string) {
    if (this.scope.flexOnly || this.scope.overviewOnly) return rejected({code:"42501"});
    const { data, error } = await this.scope.client.rpc("portal_journal_command", {
      ...this.params, p_request_id: requestId, p_command: command,
    });
    if (error) rejected(error);
    return this.checked(data);
  }
  async upload(program: string, instructor: string, session: number, file: Blob) {
    if (this.scope.flexOnly || this.scope.overviewOnly) return rejected({code:"42501"});
    const { projectId, userId, client } = this.scope;
    const path = `${projectId}/${program}/${instructor}/${session}/${userId}/${crypto.randomUUID()}.jpg`;
    const { error } = await client.storage.from(journalBucket).upload(path, file, {
      contentType: "image/jpeg", upsert: false, cacheControl: "0",
    });
    if (error) throw new JournalError("offline", "사진 업로드에 실패했습니다. 선택한 사진은 그대로 있습니다. 다시 저장해 주세요.");
    return path;
  }
  async download(path: string) {
    if (this.scope.flexOnly || this.scope.overviewOnly) return rejected({code:"42501"});
    const { data, error } = await this.scope.client.storage.from(journalBucket).download(path);
    if (error || !data || data.type !== "image/jpeg") throw new JournalError("offline", "저장한 사진을 불러오지 못했습니다.");
    return data;
  }
}

export async function journalPhoto(file: File) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 10 * 1024 * 1024) {
    throw new JournalError("input", "JPG·PNG·WebP 사진을 10MB 이하로 선택해 주세요.");
  }
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 960; canvas.height = 480;
    const context = canvas.getContext("2d");
    if (!context) throw Error();
    const scale = Math.max(960 / image.width, 480 / image.height);
    const w = image.width * scale, h = image.height * scale;
    context.fillStyle = "white"; context.fillRect(0, 0, 960, 480);
    context.drawImage(image, (960-w)/2, (480-h)/2, w, h);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(Error()), "image/jpeg", .84));
  } finally { image.close(); }
}
