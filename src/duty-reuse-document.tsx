import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { decodeFoundationText } from "./foundation-csv-preview";
import { SharedDutyError } from "./shared-staff-duty-api";
import { staffWorkflowFileMaxBytes, workflowFileContentType, type StaffWorkflowFile } from "./staff-workflow-files-api";
import { materialCopyName, materialTextCopy } from "./staff-workflow-received-copy";
import { saveWorkflowFile } from "./staff-workflow-save-file";
import "./duty-reuse-document.css";

type Props = {
  file: StaffWorkflowFile;
  download: (caseId: string, file: StaffWorkflowFile) => Promise<Blob>;
  disabled: boolean;
  revision?: File;
  onUse?: (copy:File)=>void;
};
type Editor = { export(): Promise<Uint8Array>; destroy(): void };
type Mode = "loading" | "editor" | "text" | "name" | "fallback" | "error";

export function ReuseDocumentButton(props: Props) {
  const [opened, setOpened] = useState("");
  const { file, disabled } = props;
  const key = [file.caseId, file.id, file.sha256, file.name].join("/");
  return <>
    <button type="button" className="reuse-doc-button" disabled={disabled} aria-haspopup="dialog"
      title={file.name + " 사본 편집"} onClick={() => setOpened(key)}>사본 편집</button>
    {opened === key && createPortal(<CopyDialog {...props} close={() => setOpened("")} />, document.body)}
  </>;
}

function CopyDialog({ file, download, disabled, revision, onUse, close }: Props & { close: () => void }) {
  const title = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<Editor | null>(null);
  const current = useRef({ file, download, disabled });
  const [source, setSource] = useState<File>();
  const [mode, setMode] = useState<Mode>("loading");
  const [attempt, setAttempt] = useState(0);
  const extension = file.name.slice(file.name.lastIndexOf("."));
  const initialName = (revision?.name ?? materialCopyName(file.name)).slice(0, -extension.length);
  const [name, setName] = useState(initialName);
  const [original, setOriginal] = useState("");
  const [text, setText] = useState("");
  const [edited, setEdited] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const dirty = !saved && (edited || name !== initialName);
  const blocked = busy || disabled;
  const valid = /[^.\s]/.test(name) && !/[\\/:*?"<>|\u0000-\u001f\u007f]/.test(name) && name.length + extension.length <= 200;
  const isDocument = /^\.(pdf|hwpx?)$/i.test(extension);
  useLayoutEffect(() => { current.current = { file, download, disabled }; });
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  useEffect(() => {
    if (!dirty) return;
    const protect = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, [dirty]);

  // Only an explicit open retrieves bytes. The file API verifies both the
  // selected placement and access to its original. No writes occur here.
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const changed = () => { if (!signal.aborted) { setSaved(false); setEdited(true); } };
    async function load() {
      const { file, download } = current.current;
      const blob = await download(file.caseId, file);
      if (signal.aborted) return;
      const input = revision ?? new File([blob], file.name, { type: file.mime });
      setSource(input);
      if (!isDocument && !/\.(txt|csv)$/i.test(file.name)) { setMode("name"); return; }
      try {
        const bytes = new Uint8Array(await input.arrayBuffer());
        if (signal.aborted) return;
        if (!isDocument) {
          const { text } = decodeFoundationText(bytes);
          setOriginal(text);
          setText(text.replace(/\r\n?/g, "\n"));
          setMode("text");
          return;
        }
        workflowFileContentType(file.name, bytes);
        const container = host.current!;
        const handle = /\.pdf$/i.test(file.name)
          ? await (await import("./document-pdf-engine")).mountPdfEditor(container, bytes, changed, { signal })
          : await (await import("./document-hangul-engine")).mountHangulEditor(container, bytes, file.name, changed, { signal });
        if (signal.aborted) { handle.destroy(); return; }
        editor.current = handle;
        setMode("editor");
      } catch {
        if (!signal.aborted) setMode("fallback");
      }
    }
    void load().catch(reason => {
      if (signal.aborted) return;
      setMode("error");
      setError(reason instanceof SharedDutyError && reason.code === "access"
        ? "이 자료의 열람 권한을 확인해 주세요." : "자료를 열지 못했습니다. 다시 시도해 주세요.");
    });
    return () => { controller.abort(); editor.current?.destroy(); editor.current = null; };
  }, [attempt, isDocument, revision]);

  async function save(useCopy = false) {
    if (blocked || !source || !valid || mode === "loading") return;
    setBusy(true);
    setError("");
    try {
      let copy = source;
      if (edited && mode === "text") copy = materialTextCopy(source, text, original);
      if (edited && mode === "editor") {
        const bytes = await editor.current!.export();
        if (!bytes.length || bytes.length > staffWorkflowFileMaxBytes) throw new Error();
        copy = new File([new Uint8Array(bytes)], file.name, { type: workflowFileContentType(file.name, bytes) });
      }
      if (!dialog.current?.open || current.current.disabled) return;
      if (useCopy && onUse) {
        const filename=name.trim() + extension;
        const type=workflowFileContentType(filename,new Uint8Array(await copy.arrayBuffer()));
        if (!dialog.current?.open || current.current.disabled) return;
        onUse(new File([copy],filename,{type}));
        close();
        return;
      }
      saveWorkflowFile(copy, name.trim() + extension);
      setSaved(true);
    } catch {
      setError(mode === "text" ? "내용과 형식을 확인해 주세요. 빈 파일은 저장할 수 없습니다."
        : "사본을 만들지 못했습니다. 문서 형식과 용량(20MB 이하)을 확인해 주세요.");
    } finally { setBusy(false); }
  }
  function dismiss() {
    if (confirm) setConfirm(false);
    else if (dirty) setConfirm(true);
    else close();
  }
  return <dialog ref={dialog} className="reuse-doc" aria-labelledby={title}
    onClick={event => event.stopPropagation()} onInput={event => event.stopPropagation()}
    onChange={event => event.stopPropagation()}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); dismiss(); }}
    onKeyDown={event => {
      if (event.key === "Escape" && !event.nativeEvent.isComposing) {
        event.stopPropagation(); event.preventDefault();
        if (!event.repeat) dismiss();
      }
    }}>
    <header><h3 id={title}>사본 편집</h3><button type="button" onClick={dismiss}>닫기</button></header>
    {confirm && <div className="reuse-doc-discard" role="alertdialog" aria-label="저장하지 않은 사본">
      <strong>수정한 내용을 버릴까요?</strong>
      <button type="button" autoFocus onClick={() => setConfirm(false)}>편집으로</button>
      <button type="button" onClick={close}>버리고 닫기</button>
    </div>}
    <section inert={confirm || blocked}>
      <label className="reuse-doc-name">사본 이름
        <input value={name} maxLength={200 - extension.length} aria-invalid={!valid}
          onChange={event => { setName(event.target.value); setSaved(false); }} />
        <span>{extension}</span>
      </label>
      {!valid && <small role="alert">경로 문자나 특수문자 없이 파일 이름을 입력하세요.</small>}
      {mode === "loading" && <small role="status">{source ? "편집기 준비 중…" : "자료 확인 중…"}</small>}
      {mode === "editor" && <small>{/\.pdf$/i.test(extension)
        ? "PDF 양식 입력과 주석 추가가 가능해요." : "한글 문서의 제목과 날짜를 직접 바꿔 보세요."}</small>}
      {mode === "text" && <textarea aria-label="사본 내용" value={text}
        onChange={event => { setText(event.target.value); setEdited(true); setSaved(false); }} />}
      {mode === "name" && <small>이름을 바꿔 내려받은 후 해당 앱에서 수정하세요.</small>}
      {mode === "fallback" && <small role="status">본문을 열지 못했습니다. 사본을 내려받아 수정하세요.</small>}
      <div className="reuse-doc-engine" ref={host} inert={mode !== "editor"}
        hidden={!isDocument || mode === "error" || mode === "fallback"} />
    </section>
    {error && <div role="alert">{error} {mode === "error" && <button type="button" disabled={blocked}
      onClick={() => { setError(""); setMode("loading"); setAttempt(value => value + 1); }}>다시 시도</button>}</div>}
    <footer inert={confirm}>
      <small role="status">{saved ? "사본을 내려받았습니다." : onUse
        ? "‘이 업무에 적용’을 누르면 수정본만 첨부됩니다. 원본은 유지됩니다." : "이전 업무의 원본은 유지됩니다."}</small>
      <button type="button" disabled={blocked || !valid || !source || mode === "loading"} onClick={() => void save()}>
        {busy ? "준비 중…" : "사본 내려받기"}
      </button>
      {onUse && <button type="button" className="reuse-doc-use" disabled={blocked || !valid || !source || mode === "loading"}
        onClick={()=>void save(true)}>수정본 사용</button>}
    </footer>
  </dialog>;
}
