import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { decodeFoundationText } from "./foundation-csv-preview";
import { foundationFilePreview, type FoundationFilePreview } from "./foundation-file-import";
import { SharedDutyError } from "./shared-staff-duty-api";
import { WorkflowFilePicker } from "./staff-workflow-file-picker";
import { workflowFileContentType, type StaffWorkflowFile } from "./staff-workflow-files-api";
import { materialCopy, materialTextCopy, rotatedMaterial } from "./staff-workflow-received-copy";
import { saveWorkflowFile } from "./staff-workflow-save-file";
import "./staff-workflow-received-preview.css";

type PreviewProps = {
  file: StaffWorkflowFile;
  load: () => Promise<Uint8Array>;
  onRevision?: (file: File) => void;
  readOnly?: boolean;
  onClose: () => void;
  disabled: boolean;
  onAccessLost: () => void;
  initialRevision?: File;
  linkTo?: {title:string; onLink:()=>void};
};
type Editor = { export(): Promise<Uint8Array>; destroy(): void };
type Preview = FoundationFilePreview | { kind: "text"; text: string; encoding: string }
  | { kind: "document"; note: string };
const failed: Preview = { kind: "download", note: "여기에서 미리볼 수 없습니다. 원본을 내려받아 수정한 뒤 아래에서 파일을 선택하세요." };

export function ReceivedMaterialPreview(props: PreviewProps) {
  const { caseId, id, sha256 } = props.file;
  const readOnly = props.readOnly || !props.onRevision;
  return createPortal(<PreviewDialog key={[caseId, id, sha256, readOnly].join("/")} {...props} readOnly={readOnly} />, document.body);
}

function PreviewDialog(props: PreviewProps) {
  const { file, disabled, readOnly } = props;
  const initialRevision = readOnly ? undefined : props.initialRevision;
  const dialog = useRef<HTMLDialogElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const editor = useRef<Editor | null>(null);
  const image = useRef<HTMLImageElement>(null);
  const current = useRef(props);
  const active = useRef(false);
  const [original, setOriginal] = useState<File>();
  const [preview, setPreview] = useState<Preview>();
  const [text, setText] = useState("");
  const [turns, setTurns] = useState(0);
  const [changed, setChanged] = useState(false);
  const [replacement, setReplacement] = useState<File>();
  const [discard, setDiscard] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const source = original && (initialRevision ?? original);
  const dirty = preview?.kind === "text" ? preview.text.replace(/\r\n?/g, "\n") !== text : changed || !!turns;
  const blocked = disabled || busy;
  useLayoutEffect(() => { current.current = props; });
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    active.current = true;
    return () => { active.current = false; node.close(); };
  }, []);

  // Use the caller's authenticated retrieval even when reopening an unsaved copy.
  async function readOriginal() {
    const bytes = await current.current.load();
    const type = workflowFileContentType(file.name, bytes);
    return new File([new Uint8Array(bytes)], file.name, { type });
  }
  function loadError(reason: unknown) {
    if (reason instanceof SharedDutyError && reason.code === "access") {
      setOriginal(undefined);
      setPreview(undefined);
      setError("자료에 접근할 권한이 없습니다.");
      current.current.onAccessLost();
    } else setError("원본을 불러오지 못했습니다. 다시 시도해 주세요.");
  }
  useEffect(() => {
    let cancelled = false;
    setError("");
    void readOriginal().then(value => { if (!cancelled) setOriginal(value); },
      reason => { if (!cancelled) loadError(reason); });
    return () => { cancelled = true; };
  }, [retry]);

  useEffect(() => {
    if (!source) return;
    const controller = new AbortController();
    const { signal } = controller;
    const host = container.current!;
    let url: string | undefined;
    const mark = () => { if (!readOnly && !signal.aborted) setChanged(true); };
    async function open(input: File) {
      if (/\.(pdf|hwpx?)$/i.test(input.name)) {
        const bytes = new Uint8Array(await input.arrayBuffer());
        if (signal.aborted) return;
        const pdf = /\.pdf$/i.test(input.name);
        const handle = pdf
          ? await (await import("./document-pdf-engine")).mountPdfEditor(host, bytes, mark, { signal, readOnly })
          : await (await import("./document-hangul-engine")).mountHangulEditor(host, bytes, input.name, mark, { signal, readOnly });
        if (signal.aborted) { handle.destroy(); return; }
        editor.current = handle;
        setPreview({ kind: "document", note: pdf ? "PDF 양식에 입력하거나 주석을 추가하세요." : "한글 문서의 내용을 직접 수정하세요." });
      } else if (/\.(txt|csv)$/i.test(input.name)) {
        const decoded = decodeFoundationText(new Uint8Array(await input.arrayBuffer()));
        if (signal.aborted) return;
        const normalized = decoded.text.replace(/\r\n?/g, "\n");
        setText(normalized);
        setPreview({ kind: "text", ...decoded });
      } else {
        const result = await foundationFilePreview(input, () => !signal.aborted);
        if (signal.aborted || !result) return;
        if (result.kind === "image") {
          url = URL.createObjectURL(input);
          image.current!.src = url;
        }
        setPreview(result);
      }
    }
    void open(source).catch(() => { if (!signal.aborted) setPreview(failed); });
    return () => {
      controller.abort();
      editor.current?.destroy();
      editor.current = null;
      if (url) URL.revokeObjectURL(url);
    };
  }, [source]);

  async function download() {
    setBusy(true);
    setError("");
    try {
      const blob = await readOriginal();
      if (active.current && !current.current.disabled) saveWorkflowFile(blob, file.name);
    } catch (reason) { if (active.current) loadError(reason); }
    finally { if (active.current) setBusy(false); }
  }
  async function changeFile(value: File | null) {
    if (blocked || readOnly) return;
    setReplacement(undefined);
    setError("");
    if (!value) return;
    setBusy(true);
    try {
      const checked = await materialCopy(value, file.sha256);
      if (active.current && !current.current.disabled) setReplacement(checked);
    } catch (reason) {
      if (active.current) setError(reason instanceof Error ? reason.message : "파일 내용을 확인해 주세요.");
    } finally { if (active.current) setBusy(false); }
  }
  async function apply() {
    if (!source || readOnly || blocked || (!replacement && !dirty)) return;
    setBusy(true);
    setError("");
    try {
      let copy = replacement;
      if (!copy) {
        let modified: File;
        if (preview?.kind === "text") modified = materialTextCopy(source, text, preview.text);
        else if (preview?.kind === "image") modified = await rotatedMaterial(source, image.current!, turns);
        else if (editor.current) {
          const bytes = await editor.current.export();
          modified = new File([new Uint8Array(bytes)], source.name, { type: source.type });
        } else return;
        copy = await materialCopy(modified, file.sha256);
      }
      if (active.current && !current.current.disabled) current.current.onRevision?.(copy);
    } catch (reason) {
      if (active.current) setError(reason instanceof Error && (reason instanceof SharedDutyError || preview?.kind !== "document")
        ? reason.message : "수정본을 만들지 못했습니다. 원본을 내려받아 수정한 뒤 파일을 선택하세요.");
    } finally { if (active.current) setBusy(false); }
  }
  function close() {
    if (discard) setDiscard(false);
    else if (dirty || replacement) setDiscard(true);
    else props.onClose();
  }
  return <dialog className="received-preview" aria-label="받은 자료 미리보기" ref={dialog}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); close(); }}
    onKeyDown={event => { if (event.key === "Escape") event.stopPropagation(); }}>
    <header>
      <div>
        <strong>{source?.name ?? file.name}</strong>
        {props.linkTo && <small>연결할 단계 · {props.linkTo.title}</small>}
        <small>{readOnly ? "읽기 전용" : initialRevision ? "수정본 편집 · 원본 " + file.name : "수정해도 원본은 그대로 유지됩니다."}</small>
      </div>
      <button type="button" disabled={blocked || !original} onClick={() => void download()} accessKey="d">원본 받기</button>
      <button type="button" onClick={close} aria-keyshortcuts="Escape">닫기</button>
    </header>
    {discard ? <section className="received-discard" role="alert">
      <strong>적용하지 않은 변경 사항을 버릴까요?</strong>
      <button type="button" autoFocus onClick={() => setDiscard(false)}>계속 편집</button>
      <button type="button" onClick={props.onClose}>버리고 닫기</button>
    </section> : null}
    <div className="received-view" inert={blocked || !!replacement || discard}>
      {!preview && !error && <span role="status">자료를 여는 중입니다…</span>}
      {preview?.kind === "text" && <>
        {!readOnly && <small>{/\.csv$/i.test(source!.name) && "CSV의 쉼표와 줄바꿈을 유지하세요. "}{preview.encoding} 원본 · UTF-8로 저장</small>}
        <textarea aria-label={readOnly ? "원본 내용" : "수정본 내용"} readOnly={readOnly} value={text} spellCheck={false}
          onChange={event => setText(event.currentTarget.value)} />
      </>}
      {preview?.kind === "table" && <>
        <small>{preview.note}</small>
        <div className="received-table" role="region" aria-label="첫 표시 시트" tabIndex={0}>
          <table>
            <thead><tr>{preview.columns.map((value, i) => <th scope="col" key={i}>{value}</th>)}</tr></thead>
            <tbody>{preview.rows.map((row, i) => <tr key={i}>{row.map((value, j) => <td key={j}>{value}</td>)}</tr>)}</tbody>
          </table>
        </div>
      </>}
      {preview?.kind === "download" && <p>{readOnly ? "이 형식은 원본을 내려받아 확인하세요." : preview.note}</p>}
      {!readOnly && preview?.kind === "image" && <div className="received-rotation">
        <button type="button" onClick={() => setTurns(value => (value + 1) % 4)}>오른쪽으로 90° 회전</button>
        <small aria-live="polite">{turns * 90}° · 회전한 사진은 다시 인코딩됩니다.</small>
      </div>}
      <div className="received-image" hidden={preview?.kind !== "image"}>
        <img ref={image} alt={source?.name ?? ""} data-side={turns % 2 === 1} style={{ transform: "rotate(" + turns * 90 + "deg)" }}
          onError={() => setPreview(failed)} />
      </div>
      {!readOnly && preview?.kind === "document" && <small>{preview.note}</small>}
      <div className="received-document" ref={container} hidden={!source || !/\.(pdf|hwpx?)$/i.test(source.name) || preview?.kind === "download"} />
    </div>
    <footer inert={discard}>
      {error && <div role="alert">{error} {!original && <button type="button" onClick={() => setRetry(value => value + 1)}>다시 시도</button>}</div>}
      {!readOnly && original && <>
        <div className="received-upload">
          <small>다른 앱에서 수정한 파일 · 20 MB 이하</small>
          <WorkflowFilePicker label="수정본 파일" selected={replacement?.name ?? null} disabled={blocked}
            onChange={value => void changeFile(value)} />
          {replacement && <div role="status">선택한 파일을 화면의 편집 내용 대신 적용합니다.
            <button type="button" disabled={blocked} onClick={() => void changeFile(null)}>선택 취소</button>
          </div>}
        </div>
        {props.linkTo && !dirty && !replacement && !initialRevision &&
          <button type="button" disabled={blocked||!preview} onClick={props.linkTo.onLink}>원본을 이 단계에 연결</button>}
        <button type="button" className="received-apply" accessKey="s"
          disabled={blocked || (!replacement && !dirty)} onClick={() => void apply()}>수정본 적용</button>
      </>}
    </footer>
  </dialog>;
}
