import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";
import type { SupabaseClient } from "@supabase/supabase-js";
import { documentFileLimit } from "./document-file-import";
import "./assessment-materials.css";

type Scope = { client: SupabaseClient; projectId: string; userId: string };
type Access = { scope: Scope; active: () => boolean };
type SourceKind = "initial" | "journal" | "plan" | "review";
type Body = Record<string, string | string[]>;
type Person = { id: string; name: string };
type Type = { id: string; name: string; builtin?: boolean };
type Row = {
  id: string;
  learnerId: string;
  learner: string;
  name: string;
  type: string;
  date?: string;
  createdAt: string;
  staff: string;
  agency?: string;
  status: string;
  comparison?: string;
  archived: boolean;
  expired: boolean;
  linked?: boolean;
  notes?: Body;
};
type FileRow = {
  id: string;
  name: string;
  mime: string;
  date: string;
  note: string;
  superseded: boolean;
};
type Detail = {
  id: string;
  learnerId: string;
  createdAt: string;
  retentionUntil: string;
  revision: number;
  archived: boolean;
  expired: boolean;
  approved?: string;
  body: Body;
  files: FileRow[];
  history: { at: string; action: string; staff: string; previous?: Body }[];
};
type Listing = {
  rows: Row[];
  learners: Person[];
  types: Type[];
  bases: string[];
  admin: boolean;
  configured: boolean;
  extraFormats: boolean;
  canEdit: boolean;
  canOriginal: boolean;
  canDownload: boolean;
  canPrint: boolean;
  canApprove: boolean;
};
type Grants = {
  can_edit?: boolean;
  can_original?: boolean;
  can_download?: boolean;
  can_print?: boolean;
  can_approve?: boolean;
};
type Configuration = {
  policy?: { retention_days: number; bases: string[]; extra_formats: boolean };
  employees: (Person & { grant?: Grants })[];
};
type Queued = {
  file: File;
  id: string;
  replaces?: string;
  note: string;
  preparedPath?: string;
};
type Preview = { blob: Blob; file: FileRow };
const bucket = "hwasun-assessment-materials";
const formats: Record<string, string> = {
  pdf: "application/pdf",
  hwp: "application/x-hwp",
  hwpx: "application/vnd.hancom.hwpx",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
};
const statuses = ["미확인", "확인 완료", "전문가 확인 필요"];
const uses = [
  "교육지원계획 수립 시 참고",
  "교육프로그램 선택 시 참고",
  "의사소통 지원 시 참고",
  "학습방법 조정 시 참고",
  "교육환경 조정 시 참고",
  "상담 및 사정 시 참고",
  "건강 및 안전지원 시 참고",
  "외부 전문기관 연계 검토",
  "단순 참고자료",
  "기타",
];
const labels: Record<string, string> = {
  name: "검사명 또는 자료명",
  type: "자료 유형",
  date: "검사 실시일 또는 자료 작성일",
  agency: "실시기관 또는 작성기관",
  examiner: "검사 실시자 또는 작성자",
  provider: "자료 제공자",
  purpose: "자료 등록 목적",
  basis: "확인한 적법한 처리 근거",
  note: "자료 관련 메모",
  expert: "검사 결과·전문가 소견 중 교육 관련 참고사항",
  strengths: "학습자의 강점",
  considerations: "교육 참여 시 고려사항",
  methods: "필요한 교육 지원방법",
  checks: "추가 확인사항",
  status: "확인 상태",
  comparison: "비교 가능한 검사 식별명",
  uses: "교육지원 활용",
};
const events: Record<string, string> = {
  create: "등록",
  edit: "수정",
  open: "열람",
  commit: "첨부 등록 또는 교체",
  file_note: "첨부 메모 수정",
  download: "다운로드 권한 확인",
  preview: "미리보기 권한 확인",
  archive: "보관 처리",
  restore: "복원",
  approve: "교육지원 문장 공유 승인",
  withdraw: "공유 철회",
  link: "기록 연결",
  print_one: "등록 기록 출력",
  print_notes: "교육지원 참고사항 출력",
  purge_start: "파기 승인",
};
const noteFields = ["strengths", "considerations", "methods", "checks", "uses"];
const value = (b: Body, key: string) =>
  typeof b[key] === "string" ? (b[key] as string) : "";
const array = (b: Body, key: string) =>
  Array.isArray(b[key]) ? (b[key] as string[]) : [];
const normalized = (text: string) =>
  text.normalize("NFKC").trim().toLocaleLowerCase("ko");
const mime = (file: File) =>
  formats[file.name.split(".").pop()?.toLowerCase() ?? ""];
async function request<T>(
  { scope, active }: Access,
  action: string,
  id?: string,
  data: Record<string, unknown> = {},
) {
  const res = await scope.client.rpc("portal_assessment_material_manage", {
    p_project: scope.projectId,
    p_action: action,
    p_id: id ?? null,
    p_data: data,
  });
  if (!active()) throw Error("접근 범위가 변경됐습니다.");
  if (res.error)
    throw Error(
      res.error.code === "42501"
        ? "담당 학습자와 자료 접근 권한을 확인해 주세요."
        : res.error.code === "P0001"
          ? res.error.message
          : "검사 자료 요청을 처리할 수 없습니다.",
    );
  return res.data as T;
}
async function original(
  { scope, active }: Access,
  materialId: string,
  mode: string,
  fileId?: string,
) {
  const res = await scope.client.functions.invoke("assessment-original", {
    body: { projectId: scope.projectId, materialId, mode, fileId },
  });
  if (!active()) throw Error("접근 범위가 변경됐습니다.");
  if (res.error)
    throw Error(
      "보호 파일을 처리하지 못했습니다. 원본 권한이나 서버 연결을 확인해 주세요.",
    );
  if (mode !== "purge" && !(res.data instanceof Blob))
    throw Error("파일 응답을 확인할 수 없습니다.");
  return mode === "purge" ? undefined : (res.data as Blob);
}
function Facts({
  body,
  types,
  only,
}: {
  body: Body;
  types: Type[];
  only?: string[];
}) {
  return (
    <dl className="am-facts">
      {Object.entries(labels)
        .filter(([key]) => !only || only.includes(key))
        .map(([key, label]) => {
          const text =
            key === "type"
              ? types.find((t) => t.id === value(body, key))?.name ||
                value(body, key)
              : value(body, key) || array(body, key).join(" · ");
          return text || key === "date" || key === "examiner" ? (
            <div key={key}>
              <dt>{label}</dt>
              <dd>{text || "미확인"}</dd>
            </div>
          ) : null;
        })}
    </dl>
  );
}

function FilePreview({
  file,
  blob,
  onClose,
}: {
  file: FileRow;
  blob: Blob;
  onClose: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    const abort = new AbortController();
    if (file.mime === "application/pdf") {
      let viewer: { destroy: () => void } | undefined;
      const target = host.current!;
      void Promise.all([import("./document-pdf-engine"), blob.arrayBuffer()])
        .then(async ([{ mountPdfEditor }, data]) => {
          if (!abort.signal.aborted)
            viewer = await mountPdfEditor(
              target,
              new Uint8Array(data),
              () => {},
              { readOnly: true, signal: abort.signal },
            );
        })
        .catch(() => {
          if (!abort.signal.aborted) setError("이 PDF를 미리 볼 수 없습니다.");
        });
      return () => {
        abort.abort();
        viewer?.destroy();
      };
    }
    const src = URL.createObjectURL(new Blob([blob], { type: file.mime }));
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [file, blob]);
  return (
    <section
      className="counsel-panel am-preview"
      aria-label="보호 첨부파일 미리보기"
    >
      <div className="am-heading">
        <h4>{file.name}</h4>
        <button onClick={onClose}>미리보기 닫기</button>
      </div>
      {error && <p role="status">{error}</p>}
      {file.mime === "application/pdf" ? (
        <div ref={host} className="am-pdf" />
      ) : (
        url && <img src={url} alt={file.name} />
      )}
    </section>
  );
}

function Settings({
  data,
  types,
  busy,
  save,
}: {
  data: Configuration;
  types: Type[];
  busy: boolean;
  save: (
    action: string,
    id: string | undefined,
    values: Record<string, unknown>,
  ) => void;
}) {
  const [staff, setStaff] = useState(data.employees[0]?.id ?? "");
  const [type, setType] = useState("");
  const [name, setName] = useState("");
  const employee = data.employees.find((e) => e.id === staff);
  const flags: [keyof Grants, string, string][] = [
    ["can_edit", "edit", "등록·수정 및 보관"],
    ["can_original", "original", "전문가 소견·원본 파일"],
    ["can_download", "download", "원본 열람·다운로드"],
    ["can_print", "print", "등록 기록·참고사항 출력"],
    ["can_approve", "approve", "강사용 문장 공유 승인"],
  ];
  return (
    <section className="counsel-panel am-stack">
      <h4>관리자 설정</h4>
      <p>
        자료 등록 전 기관에서 승인한 적법한 처리 근거와 보유기간을 입력해
        주세요.
      </p>
      <form
        key={JSON.stringify(data.policy)}
        className="am-grid"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          save("configure", undefined, {
            days: Number(f.get("days")),
            bases: String(f.get("bases"))
              .split("\n")
              .map((s) => s.trim())
              .filter(Boolean),
            extraFormats: f.get("extra") === "on",
          });
        }}
      >
        <label>
          보유기간(등록일 기준 일수)
          <input
            required
            name="days"
            type="number"
            min="1"
            max="36500"
            defaultValue={data.policy?.retention_days}
          />
        </label>
        <label>
          승인된 적법한 처리 근거(한 줄에 하나씩)
          <textarea
            name="bases"
            required
            rows={3}
            defaultValue={data.policy?.bases.join("\n")}
          />
        </label>
        <label className="am-check">
          <input
            name="extra"
            type="checkbox"
            defaultChecked={data.policy?.extra_formats}
          />
          워드 및 이미지 첨부 승인
        </label>
        <button disabled={busy}>보유 및 처리 기준 저장</button>
      </form>
      <label>
        권한을 부여할 상담 직원
        <select value={staff} onChange={(e) => setStaff(e.target.value)}>
          <option value="">직원 선택</option>
          {data.employees.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </select>
      </label>
      {employee && (
        <form
          key={employee.id + JSON.stringify(employee.grant)}
          className="am-grid"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            save(
              "grant",
              employee.id,
              Object.fromEntries(
                flags.map(([, key]) => [key, f.get(key) === "on"]),
              ),
            );
          }}
        >
          {flags.map(([field, key, label]) => (
            <label key={key} className="am-check">
              <input
                name={key}
                type="checkbox"
                defaultChecked={employee.grant?.[field]}
              />
              {label}
            </label>
          ))}
          <button disabled={busy}>직원별 권한 저장</button>
        </form>
      )}
      <form
        className="am-grid"
        onSubmit={(e) => {
          e.preventDefault();
          const prior = types.find((t) => t.id === type);
          save(
            "type",
            prior?.builtin ? undefined : (prior?.id ?? crypto.randomUUID()),
            { name, ...(prior?.builtin ? { builtin: prior.id } : {}) },
          );
        }}
      >
        <label>
          관리할 자료 유형
          <select
            value={type}
            onChange={(e) => {
              setType(e.target.value);
              setName(types.find((t) => t.id === e.target.value)?.name ?? "");
            }}
          >
            <option value="">새 유형</option>
            {types.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          유형 이름
          <input
            required
            maxLength={100}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <button disabled={busy}>자료 유형 저장</button>
      </form>
    </section>
  );
}

export function AssessmentMaterials({
  scope,
  active,
  learnerId,
}: Access & { learnerId?: string }) {
  const access = { scope, active };
  const [listing, setListing] = useState<Listing>();
  const [details, setDetails] = useState<Detail>();
  const [draft, setDraft] = useState<{
    id: string;
    learnerId: string;
    revision: number;
    body: Body;
  }>();
  const [settings, setSettings] = useState<Configuration>();
  const [queue, setQueue] = useState<Queued[]>([]);
  const [replace, setReplace] = useState("");
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [message, tell] = useState("");
  const [preview, setPreview] = useState<Preview>();
  const [print, setPrint] = useState<{
    title: string;
    rows?: Row[];
    record?: Detail;
    only?: string[];
  }>();
  const lock = useRef(false);
  const refresh = async () =>
    setListing(
      await request<Listing>(access, "list", undefined, { learnerId }),
    );
  async function run(work: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    tell("");
    try {
      await work();
    } catch (error) {
      if (active()) tell((error as Error).message);
    } finally {
      lock.current = false;
      if (active()) setBusy(false);
    }
  }
  useEffect(() => {
    void run(refresh);
  }, [learnerId]);
  useEffect(() => {
    if (!print) return;
    const done = () => setPrint(undefined);
    window.addEventListener("afterprint", done, { once: true });
    window.print();
    return () => window.removeEventListener("afterprint", done);
  }, [print]);
  const typeName = (id: string) =>
    listing?.types.find((t) => t.id === id)?.name ?? id;
  const open = async (id: string) => {
    setPreview(undefined);
    setDetails(await request<Detail>(access, "open", id));
    setDraft(undefined);
    setQueue([]);
    setSettings(undefined);
  };
  const rows = (listing?.rows ?? []).filter(
    (r) =>
      r.learner.includes(filters.name?.trim() ?? "") &&
      (!filters.type || r.type === filters.type) &&
      (!filters.createdFrom ||
        r.createdAt.slice(0, 10) >= filters.createdFrom) &&
      (!filters.createdTo || r.createdAt.slice(0, 10) <= filters.createdTo) &&
      (!filters.examFrom || Boolean(r.date && r.date >= filters.examFrom)) &&
      (!filters.examTo || Boolean(r.date && r.date <= filters.examTo)) &&
      (filters.archived === "yes"
        ? r.archived || r.expired
        : !r.archived && !r.expired),
  );
  const selectedRow = listing?.rows.find((row) => row.id === details?.id);
  const compare =
    selectedRow && listing
      ? listing.rows
          .filter(
            (r) =>
              r.learnerId === selectedRow.learnerId &&
              !r.archived &&
              !r.expired &&
              normalized(r.comparison || r.name) ===
                normalized(selectedRow.comparison || selectedRow.name),
          )
          .sort(
            (a, b) =>
              (a.date || "9999").localeCompare(b.date || "9999") ||
              a.createdAt.localeCompare(b.createdAt),
          )
      : [];
  function begin() {
    setDraft({
      id: crypto.randomUUID(),
      learnerId:
        learnerId ??
        (listing?.learners.length === 1 ? listing.learners[0].id : ""),
      revision: 0,
      body: { status: "미확인" },
    });
    setDetails(undefined);
    setQueue([]);
    setPreview(undefined);
    setSettings(undefined);
  }
  function selectFiles(list: FileList | null) {
    if (!list || !listing) return;
    const files = Array.from(list);
    if (replace && files.length !== 1) {
      tell("교체할 파일을 한 개만 선택해 주세요.");
      return;
    }
    if (
      files.some(
        (f) =>
          !mime(f) ||
          !f.size ||
          f.size > documentFileLimit ||
          (!listing.extraFormats &&
            ![
              "application/pdf",
              "application/x-hwp",
              "application/vnd.hancom.hwpx",
            ].includes(mime(f))),
      )
    ) {
      tell("관리자가 승인한 형식과 파일당 20 MB 제한을 확인해 주세요.");
      return;
    }
    setQueue((q) => [
      ...q,
      ...files.map((file) => ({
        file,
        id: crypto.randomUUID(),
        replaces: replace || undefined,
        note: "",
      })),
    ]);
    setReplace("");
  }
  async function checkedFile(file: File) {
    const type = mime(file);
    const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    const starts = (...bytes: number[]) =>
      bytes.every((byte, i) => header[i] === byte);
    const valid =
      type === "application/pdf"
        ? starts(0x25, 0x50, 0x44, 0x46, 0x2d)
        : type === "application/vnd.hancom.hwpx" ||
            type ===
              "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          ? starts(0x50, 0x4b, 0x03, 0x04)
          : type === "application/x-hwp" || type === "application/msword"
            ? starts(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1)
            : type === "image/png"
              ? starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)
              : type === "image/jpeg"
                ? starts(0xff, 0xd8, 0xff)
                : type === "image/webp" &&
                  starts(0x52, 0x49, 0x46, 0x46) &&
                  header
                    .slice(8, 12)
                    .every((byte, i) => [0x57, 0x45, 0x42, 0x50][i] === byte);
    if (!valid) throw Error("파일 확장자와 원본 형식이 일치하지 않습니다.");
    return new Blob([file], { type });
  }
  async function upload(id: string) {
    for (const item of queue) {
      const binary = await checkedFile(item.file);
      if (!active()) return;
      const path =
        item.preparedPath ??
        (
          await request<{ path: string }>(access, "prepare", id, {
            fileId: item.id,
            name: item.file.name,
            mime: mime(item.file),
            bytes: item.file.size,
            replaces: item.replaces,
            note: item.note,
          })
        ).path;
      setQueue((q) =>
        q.map((f) => (f.id === item.id ? { ...f, preparedPath: path } : f)),
      );
      await scope.client.storage.from(bucket).upload(path, binary, {
        contentType: mime(item.file),
        upsert: false,
        cacheControl: "0",
      });
      if (!active()) return;
      await request(access, "commit", id, { fileId: item.id });
      setQueue((q) => q.filter((f) => f.id !== item.id));
    }
  }
  function save() {
    if (!draft) return;
    void run(async () => {
      await request(access, "save", draft.id, {
        learnerId: draft.learnerId,
        revision: draft.revision,
        body: draft.body,
      });
      const stored = await request<Detail>(access, "open", draft.id);
      setDraft({
        id: stored.id,
        learnerId: stored.learnerId,
        revision: stored.revision,
        body: stored.body,
      });
      await refresh();
      try {
        await upload(draft.id);
      } catch (error) {
        const latest = await request<Detail>(access, "open", draft.id);
        setDraft({
          id: latest.id,
          learnerId: latest.learnerId,
          revision: latest.revision,
          body: latest.body,
        });
        throw error;
      }
      await open(draft.id);
      await refresh();
      tell("자료를 등록했습니다.");
    });
  }
  function fileAction(file: FileRow, mode: "preview" | "download") {
    if (!details) return;
    void run(async () => {
      const blob = await original(access, details.id, mode, file.id);
      if (!blob) return;
      if (mode === "preview") {
        setPreview({ blob, file });
        return;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = file.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  }
  const attach = (
    <div className="am-stack">
      <label>
        첨부파일 추가{replace ? " · 현재 파일 교체" : ""}
        <input
          type="file"
          accept={
            listing?.extraFormats
              ? ".pdf,.hwp,.hwpx,.doc,.docx,.png,.jpg,.jpeg,.webp"
              : ".pdf,.hwp,.hwpx"
          }
          multiple={!replace}
          onChange={(e) => {
            selectFiles(e.target.files);
            e.target.value = "";
          }}
        />
      </label>
      {replace && (
        <button type="button" onClick={() => setReplace("")}>
          교체 취소
        </button>
      )}
      <small>
        PDF·HWP·HWPX{listing?.extraFormats ? "·DOC·DOCX·PNG·JPEG·WebP" : ""} ·
        파일당 20 MB
      </small>
      {queue.map((q) => (
        <div className="am-grid" key={q.id}>
          <strong>{q.file.name}</strong>
          <label>
            첨부 메모
            <input
              maxLength={1000}
              value={q.note}
              onChange={(e) =>
                setQueue((previous) =>
                  previous.map((f) =>
                    f.id === q.id ? { ...f, note: e.target.value } : f,
                  ),
                )
              }
            />
          </label>
          <button
            type="button"
            onClick={() =>
              setQueue((previous) => previous.filter((f) => f.id !== q.id))
            }
          >
            선택에서 제외
          </button>
        </div>
      ))}
    </div>
  );
  const linkedLearner =
    learnerId || listing?.learners.find((l) => l.name === filters.name)?.id;
  return (
    <section className="assessment-materials am-stack">
      <div className="am-heading">
        <h3>검사 및 관련 자료</h3>
        <div className="wait-tools">
          {listing?.canEdit && listing.configured && !draft && (
            <button className="primary" disabled={busy} onClick={begin}>
              신규 자료 등록
            </button>
          )}
          {listing?.admin && (
            <button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const data = await request<Configuration>(access, "admin");
                  setSettings(data);
                  setDraft(undefined);
                  setDetails(undefined);
                  setPreview(undefined);
                })
              }
            >
              자료 유형 및 보안 설정
            </button>
          )}
        </div>
      </div>
      {message && <p role="status">{message}</p>}
      {busy && <p role="status">처리 중…</p>}
      {listing && !listing.configured && (
        <p>관리자가 자료 처리 근거와 보유기간을 먼저 설정해야 합니다.</p>
      )}
      {listing && settings && (
        <Settings
          data={settings}
          types={listing.types}
          busy={busy}
          save={(action, id, values) =>
            void run(async () => {
              await request(access, action, id, values);
              setSettings(await request<Configuration>(access, "admin"));
              await refresh();
              tell("설정을 저장했습니다.");
            })
          }
        />
      )}
      {listing && !details && !draft && !settings && (
        <>
          <section className="counsel-panel am-grid" aria-label="자료 검색">
            {!learnerId && (
              <label>
                학습자 성명
                <input
                  value={filters.name ?? ""}
                  onChange={(e) =>
                    setFilters({ ...filters, name: e.target.value })
                  }
                />
              </label>
            )}
            <label>
              자료 유형
              <select
                value={filters.type ?? ""}
                onChange={(e) =>
                  setFilters({ ...filters, type: e.target.value })
                }
              >
                <option value="">전체</option>
                {listing.types.map((t) => (
                  <option value={t.id} key={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
            {(
              [
                ["createdFrom", "자료 등록 시작일"],
                ["createdTo", "자료 등록 종료일"],
                ["examFrom", "검사 실시 시작일"],
                ["examTo", "검사 실시 종료일"],
              ] as const
            ).map(([id, title]) => (
              <label key={id}>
                {title}
                <input
                  type="date"
                  value={filters[id] ?? ""}
                  onChange={(e) =>
                    setFilters({ ...filters, [id]: e.target.value })
                  }
                />
              </label>
            ))}
            <label className="am-check">
              <input
                type="checkbox"
                checked={filters.archived === "yes"}
                onChange={(e) =>
                  setFilters({
                    ...filters,
                    archived: e.target.checked ? "yes" : "",
                  })
                }
              />
              보관·만료 자료
            </label>
            <button onClick={() => setFilters({})}>검색 초기화</button>
          </section>
          <div className="am-table">
            <table>
              <thead>
                <tr>
                  {[
                    "학습자",
                    "자료 유형",
                    "자료명",
                    "검사·작성일",
                    "기관",
                    "등록일",
                    "등록 담당자",
                    "확인 상태",
                    "상세보기",
                  ].map((x) => (
                    <th key={x}>{x}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>{r.learner}</td>
                    <td>{typeName(r.type)}</td>
                    <td>{r.name}</td>
                    <td>{r.date || "미확인"}</td>
                    <td>{r.agency || "미확인"}</td>
                    <td>{r.createdAt.slice(0, 10)}</td>
                    <td>{r.staff}</td>
                    <td>
                      {r.expired
                        ? "보유기간 만료"
                        : r.archived
                          ? "보관"
                          : r.status}
                    </td>
                    <td>
                      <button
                        disabled={busy}
                        onClick={() => void run(() => open(r.id))}
                      >
                        보기
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!rows.length && <p>등록된 자료 없음</p>}
          {listing.canPrint && (
            <form
              className="am-grid"
              onSubmit={(e) => {
                e.preventDefault();
                const learner = new FormData(e.currentTarget).get("learner");
                void run(async () =>
                  setPrint({
                    title: "학습자별 검사 및 관련 자료 목록",
                    rows: await request<Row[]>(
                      access,
                      "print_list",
                      undefined,
                      { learnerId: learner },
                    ),
                  }),
                );
              }}
            >
              <label>
                목록을 출력할 학습자
                <select
                  name="learner"
                  defaultValue={linkedLearner ?? ""}
                  required
                >
                  <option value="">학습자 선택</option>
                  {listing.learners.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </label>
              <button disabled={busy}>자료 목록 A4 출력</button>
            </form>
          )}
        </>
      )}
      {listing && draft && (
        <form
          className="counsel-panel am-stack"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <fieldset disabled={busy}>
            <h4>{draft.revision ? "자료 수정" : "신규 자료 등록"}</h4>
            <label>
              학습자
              <select
                required
                disabled={Boolean(
                  learnerId || draft.revision || listing.learners.length === 1,
                )}
                value={draft.learnerId}
                onChange={(e) =>
                  setDraft({ ...draft, learnerId: e.target.value })
                }
              >
                <option value="">선택</option>
                {listing.learners.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="am-grid">
              <label>
                자료 유형
                <select
                  required
                  value={value(draft.body, "type")}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      body: { ...draft.body, type: e.target.value },
                    })
                  }
                >
                  <option value="">선택</option>
                  {listing.types.map((t) => (
                    <option value={t.id} key={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </label>
              {["name", "date", "agency", "examiner", "provider"].map((key) => (
                <label key={key}>
                  {labels[key]}
                  <input
                    type={key === "date" ? "date" : "text"}
                    required={key === "name"}
                    maxLength={1000}
                    placeholder={
                      key === "examiner" ? "미입력 시 미확인" : undefined
                    }
                    value={value(draft.body, key)}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        body: { ...draft.body, [key]: e.target.value },
                      })
                    }
                  />
                </label>
              ))}
              <label>
                자료 등록 목적
                <input
                  required
                  maxLength={1000}
                  value={value(draft.body, "purpose")}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      body: { ...draft.body, purpose: e.target.value },
                    })
                  }
                />
              </label>
              <label>
                {labels.basis}
                <select
                  required
                  value={value(draft.body, "basis")}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      body: { ...draft.body, basis: e.target.value },
                    })
                  }
                >
                  <option value="">선택</option>
                  {listing.bases.map((b) => (
                    <option key={b}>{b}</option>
                  ))}
                </select>
              </label>
              <label>
                확인 상태
                <select
                  value={value(draft.body, "status")}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      body: { ...draft.body, status: e.target.value },
                    })
                  }
                >
                  {statuses.map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </label>
            </div>
            <small>
              검사일을 비우면 미확인으로 기록됩니다. 등록일과 담당자는 저장할 때
              기록됩니다.
            </small>
            {listing.canOriginal && attach}
            {listing.canOriginal && (
              <label>
                {labels.expert}
                <textarea
                  rows={3}
                  maxLength={3500}
                  value={value(draft.body, "expert")}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      body: { ...draft.body, expert: e.target.value },
                    })
                  }
                />
              </label>
            )}
            <h4>직원이 작성하는 교육지원 참고사항</h4>
            <div className="am-grid">
              {[...noteFields.filter((x) => x !== "uses"), "note"].map(
                (key) => (
                  <label key={key}>
                    {labels[key]}
                    <textarea
                      rows={2}
                      maxLength={3500}
                      value={value(draft.body, key)}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          body: { ...draft.body, [key]: e.target.value },
                        })
                      }
                    />
                  </label>
                ),
              )}
            </div>
            <label>
              비교 가능한 검사 식별명(선택)
              <input
                maxLength={200}
                value={value(draft.body, "comparison")}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    body: { ...draft.body, comparison: e.target.value },
                  })
                }
              />
            </label>
            <fieldset className="am-grid">
              <legend>교육지원 활용</legend>
              {uses.map((use) => (
                <label className="am-check" key={use}>
                  <input
                    type="checkbox"
                    checked={array(draft.body, "uses").includes(use)}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        body: {
                          ...draft.body,
                          uses: e.target.checked
                            ? [...array(draft.body, "uses"), use]
                            : array(draft.body, "uses").filter(
                                (x) => x !== use,
                              ),
                        },
                      })
                    }
                  />
                  {use}
                </label>
              ))}
            </fieldset>
            <div className="wait-tools">
              <button
                type="button"
                onClick={() => {
                  setDraft(undefined);
                  setQueue([]);
                }}
              >
                닫기
              </button>
              <button className="primary">자료 저장</button>
            </div>
          </fieldset>
        </form>
      )}
      {listing && details && !draft && (
        <section className="counsel-panel am-stack">
          <div className="am-heading">
            <h4>{value(details.body, "name")}</h4>
            <button
              onClick={() => {
                setDetails(undefined);
                setPreview(undefined);
                setQueue([]);
              }}
            >
              목록
            </button>
          </div>
          <p>
            {selectedRow?.learner} · 등록 {details.createdAt.slice(0, 10)} ·{" "}
            {selectedRow?.staff} · 보유기한 {details.retentionUntil}
          </p>
          <Facts
            body={details.body}
            types={listing.types}
            only={Object.keys(labels).filter((k) => !noteFields.includes(k))}
          />
          {!details.archived && !details.expired && (
            <>
              <h4>교육지원 참고사항</h4>
              <Facts
                body={details.body}
                types={listing.types}
                only={noteFields}
              />
              {listing.canOriginal && (
                <>
                  <h4>보호 첨부파일</h4>
                  {details.files.map((f) => (
                    <div className="am-file" key={f.id}>
                      <div>
                        <strong>{f.name}</strong>
                        <p>
                          {f.date.slice(0, 10)}
                          {f.superseded ? " · 이전 파일" : ""}
                          {f.note && <> · {f.note}</>}
                        </p>
                      </div>
                      <div className="wait-tools">
                        {listing.canDownload &&
                          [
                            "application/pdf",
                            "image/png",
                            "image/jpeg",
                            "image/webp",
                          ].includes(f.mime) && (
                            <button
                              disabled={busy}
                              onClick={() => fileAction(f, "preview")}
                            >
                              미리보기
                            </button>
                          )}
                        {listing.canDownload && (
                          <button
                            disabled={busy}
                            onClick={() => fileAction(f, "download")}
                          >
                            다운로드
                          </button>
                        )}
                        {listing.canEdit && !f.superseded && (
                          <button
                            disabled={busy}
                            onClick={() => setReplace(f.id)}
                          >
                            파일 교체
                          </button>
                        )}
                      </div>
                      {listing.canEdit && (
                        <details>
                          <summary>첨부 메모 수정</summary>
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              const note = new FormData(e.currentTarget).get(
                                "note",
                              );
                              void run(async () => {
                                await request(access, "file_note", details.id, {
                                  fileId: f.id,
                                  note,
                                });
                                await open(details.id);
                              });
                            }}
                          >
                            <input
                              aria-label="첨부 메모"
                              name="note"
                              maxLength={1000}
                              defaultValue={f.note}
                            />
                            <button disabled={busy}>메모 저장</button>
                          </form>
                        </details>
                      )}
                    </div>
                  ))}
                  {listing.canEdit && (
                    <fieldset disabled={busy}>
                      {attach}
                      {queue.length > 0 && (
                        <button
                          onClick={() =>
                            void run(async () => {
                              await upload(details.id);
                              await open(details.id);
                              tell("첨부파일을 저장했습니다.");
                            })
                          }
                        >
                          첨부파일 저장
                        </button>
                      )}
                    </fieldset>
                  )}
                </>
              )}
              {preview && (
                <FilePreview
                  key={preview.file.id}
                  file={preview.file}
                  blob={preview.blob}
                  onClose={() => setPreview(undefined)}
                />
              )}
              {listing.canApprove && (
                <details>
                  <summary>강사용 교육지원 문장 승인</summary>
                  <form
                    key={details.id + details.revision}
                    onSubmit={(e) => {
                      e.preventDefault();
                      const summary = new FormData(e.currentTarget).get(
                        "summary",
                      );
                      void run(async () => {
                        await request(access, "approve", details.id, {
                          summary,
                          revision: details.revision,
                        });
                        await open(details.id);
                        tell("교육지원 문장을 공유 승인했습니다.");
                      });
                    }}
                  >
                    <label>
                      교육 참여에 필요한 지원방법만 입력
                      <textarea
                        required
                        rows={3}
                        maxLength={1200}
                        name="summary"
                        defaultValue={details.approved ?? ""}
                      />
                    </label>
                    <button disabled={busy}>검토한 문장 공유 승인</button>
                    {details.approved && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            await request(access, "withdraw", details.id, {
                              revision: details.revision,
                            });
                            await open(details.id);
                          })
                        }
                      >
                        공유 철회
                      </button>
                    )}
                  </form>
                </details>
              )}
              <div className="wait-tools">
                {listing.canEdit && (
                  <button
                    disabled={busy}
                    onClick={() => {
                      setPreview(undefined);
                      setQueue([]);
                      setDraft({
                        id: details.id,
                        learnerId: details.learnerId,
                        revision: details.revision,
                        body: details.body,
                      });
                    }}
                  >
                    자료 수정
                  </button>
                )}
                {listing.canPrint &&
                  (["print_one", "print_notes"] as const).map((action) => (
                    <button
                      key={action}
                      disabled={busy}
                      onClick={() =>
                        void run(async () =>
                          setPrint({
                            title:
                              action === "print_one"
                                ? "개별 자료 등록 기록"
                                : "교육지원 참고사항",
                            record: await request<Detail>(
                              access,
                              action,
                              details.id,
                            ),
                            only:
                              action === "print_notes" ? noteFields : undefined,
                          }),
                        )
                      }
                    >
                      {action === "print_one"
                        ? "등록 기록 A4 출력"
                        : "교육지원 참고사항 A4 출력"}
                    </button>
                  ))}
              </div>
            </>
          )}
          {compare.length > 1 && (
            <details open>
              <summary>비교 가능한 이전 검사 자료</summary>
              <ol>
                {compare.map((r, i) => (
                  <li key={r.id}>
                    {i === 0 && r.date ? "최초 확인 검사일 · " : ""}
                    {r.date || "실시일 미확인"} · {r.name}
                    <button
                      disabled={busy || r.id === details.id}
                      onClick={() => void run(() => open(r.id))}
                    >
                      자료 보기
                    </button>
                  </li>
                ))}
              </ol>
            </details>
          )}
          {!!details.history.length && (
            <details>
              <summary>자료 열람 및 변경 이력</summary>
              {details.history.map((event, i) => (
                <details key={i}>
                  <summary>
                    {event.at.slice(0, 16).replace("T", " ")} · {event.staff} ·{" "}
                    {events[event.action] ?? event.action}
                  </summary>
                  {event.previous && (
                    <Facts body={event.previous} types={listing.types} />
                  )}
                </details>
              ))}
            </details>
          )}
          {listing.canEdit && !details.archived && (
            <details>
              <summary>자료 보관 처리</summary>
              <p>업무 화면과 강사용 공유에서 자료를 내립니다.</p>
              <button
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await request(access, "archive", details.id);
                    await open(details.id);
                    await refresh();
                  })
                }
              >
                보관 처리 확정
              </button>
            </details>
          )}
          {listing.canEdit && details.archived && !details.expired && (
            <button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await request(access, "restore", details.id);
                  await open(details.id);
                  await refresh();
                })
              }
            >
              보관 자료 복원
            </button>
          )}
          {listing.admin &&
            listing.canOriginal &&
            details.archived &&
            details.expired && (
              <details>
                <summary>보유기간이 지난 자료 파기</summary>
                <button
                  disabled={busy}
                  onClick={() => {
                    if (
                      window.confirm(
                        "원본 파일과 자료 내용을 영구 파기하시겠습니까?",
                      )
                    )
                      void run(async () => {
                        await original(access, details.id, "purge");
                        setDetails(undefined);
                        await refresh();
                        tell("보유기간이 지난 자료를 파기했습니다.");
                      });
                  }}
                >
                  파기 승인 및 실행
                </button>
              </details>
            )}
        </section>
      )}
      {print &&
        createPortal(
          <article className="am-print">
            <h1>화순장애인평생교육원 {print.title}</h1>
            {print.rows?.map((r) => (
              <p key={r.id}>
                {r.learner} · {typeName(r.type)} · {r.name} ·{" "}
                {r.date || "실시일 미확인"} · {r.agency || "기관 미확인"} · 등록{" "}
                {r.createdAt.slice(0, 10)} · {r.staff}
              </p>
            ))}
            {print.rows?.length === 0 && <p>등록된 자료 없음</p>}
            {print.record && (
              <>
                <p>
                  {
                    listing?.learners.find(
                      (l) => l.id === print.record?.learnerId,
                    )?.name
                  }{" "}
                  · {value(print.record.body, "name")} · 등록{" "}
                  {print.record.createdAt.slice(0, 10)}
                </p>
                <Facts
                  body={print.record.body}
                  types={listing?.types ?? []}
                  only={print.only}
                />
              </>
            )}
          </article>,
          document.body,
        )}
    </section>
  );
}

export function AssessmentReferences({
  scope,
  active,
  kind,
  id,
}: Access & { kind: SourceKind; id: string }) {
  const access = { scope, active };
  const [rows, setRows] = useState<Row[]>();
  const [notice, setNotice] = useState("");
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false);
  const reference = { sourceId: id, sourceKind: kind };
  const load = () =>
    request<Row[]>(access, "related", undefined, reference).then(setRows);
  return (
    <details
      onToggle={(e) => {
        if (e.currentTarget.open)
          void load().catch(() =>
            setNotice("연결된 학습자와 자료 조회 권한을 확인해 주세요."),
          );
      }}
    >
      <summary>검사 및 관련 자료 참고</summary>
      {notice && <p role="status">{notice}</p>}
      {rows
        ?.filter((r) => r.linked)
        .map((r) => (
          <details key={r.id}>
            <summary>
              {r.name} · {r.date || "실시일 미확인"}
            </summary>
            <Facts body={r.notes ?? {}} only={noteFields} types={[]} />
          </details>
        ))}
      {rows?.length === 0 && <p>등록된 자료 없음</p>}
      {!!rows?.some((r) => !r.linked) && (
        <div className="wait-tools">
          <label>
            참고할 자료
            <select
              value={selected}
              onChange={(e) => setSelected(e.target.value)}
            >
              <option value="">선택</option>
              {rows
                .filter((r) => !r.linked)
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
            </select>
          </label>
          <button
            disabled={!selected || busy}
            onClick={() => {
              setBusy(true);
              setNotice("");
              void request(access, "link", selected, reference)
                .then(load)
                .then(() => {
                  setSelected("");
                  setNotice("자료를 연결했습니다.");
                })
                .catch((e) => setNotice(e.message))
                .finally(() => setBusy(false));
            }}
          >
            자료 연결
          </button>
        </div>
      )}
    </details>
  );
}

export function mountAssessmentMaterials(
  host: HTMLElement,
  getScope: () => Scope | null,
) {
  const scope = getScope();
  if (!scope) {
    host.textContent = "자료 접근 권한이 있는 직원 계정으로 접속해 주세요.";
    return;
  }
  const root = createRoot(host);
  let disposed = false;
  const active = () =>
    !disposed &&
    host.isConnected &&
    scope.userId === getScope()?.userId &&
    scope.projectId === getScope()?.projectId;
  root.render(<AssessmentMaterials scope={scope} active={active} />);
  const observer = new MutationObserver(() => {
    if (!active()) close();
  });
  observer.observe(document.body, { subtree: true, childList: true });
  function close() {
    if (disposed) return;
    disposed = true;
    observer.disconnect();
    root.unmount();
  }
  return close;
}
