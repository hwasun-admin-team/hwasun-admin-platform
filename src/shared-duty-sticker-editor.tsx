import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { Sticker } from "./shared-duty-calendar-memos";
import { readBlocks, restoreText, stickerImage } from "./shared-duty-sticker-content";

function ImageViewer({ url, close }: { url: string; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return createPortal(<dialog ref={ref} className="duty-image-view" aria-label="이미지 보기"
    onCancel={close} onClick={event => { if (event.target === ref.current) close(); }}>
    <img src={url} alt="메모 첨부 이미지" />
    <button type="button" onClick={close}>닫기</button>
  </dialog>, document.body);
}

function Images({ images, remove, disabled }: { images: string[]; remove: (index: number) => void; disabled: boolean }) {
  const [active, setActive] = useState<number | null>(null);
  const [view, setView] = useState(false);
  const url = active === null ? null : images[active];
  return <div className="duty-sticker-images" onKeyDown={event => {
    if (event.key === "Escape") setActive(null);
  }} onBlur={event => {
    if (!view && !event.currentTarget.contains(event.relatedTarget)) setActive(null);
  }}>
    {images.map((src, index) => <button key={index} type="button" aria-label={"이미지 " + (index + 1) + " 메뉴"}
      disabled={disabled} aria-expanded={index === active} onClick={() => setActive(index === active ? null : index)}
      onContextMenu={event => { event.preventDefault(); event.currentTarget.focus(); setActive(index); }}>
      <img src={src} alt="" />
    </button>)}
    {url && active !== null && <div className="duty-image-options">
      <button type="button" onClick={() => setView(true)}>이미지 보기</button>
      <a href={url} download={"메모-" + (active + 1) + "." + url.slice(11, url.indexOf(";"))}
        onClick={() => setActive(null)}>장치에 저장</a>
      <button type="button" onClick={() => { remove(active); setActive(null); }}>이미지 삭제</button>
      {view && <ImageViewer url={url} close={() => { setView(false); setActive(null); }} />}
    </div>}
  </div>;
}

const formats = [
  ["bold", "굵게", <b>B</b>], ["italic", "기울임꼴", <i>I</i>], ["underline", "밑줄", <u>U</u>],
  ["strikeThrough", "취소선", <s>ab</s>],
  ["insertUnorderedList", "글머리 기호 전환", <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
    <path d="M2 4h2m2 0h10M2 9h2m2 0h10M2 14h2m2 0h10" fill="none" stroke="currentColor" strokeWidth="1.5" />
  </svg>],
] as const;

type Props = {
  draft: Sticker;
  field: RefObject<HTMLDivElement | null>;
  disabled: boolean;
  onChange: (draft: Sticker) => void;
  loading: (busy: boolean) => void;
  report: (message: string) => void;
};

export function StickerEditor({ draft, field, disabled, onChange, loading, report }: Props) {
  const picker = useRef<HTMLInputElement>(null);
  const [pressed, setPressed] = useState<string[]>([]);
  const images = draft.content?.images ?? [];
  const initial = useRef(draft);
  useLayoutEffect(() => {
    restoreText(field.current!, initial.current.text, initial.current.content);
  }, [field]);

  useEffect(() => {
    function refresh() {
      const selected = window.getSelection();
      const inside = field.current?.contains(selected?.anchorNode ?? null);
      setPressed(inside ? formats.map(([cmd]) => cmd).filter(cmd => document.queryCommandState(cmd)) : []);
    }
    document.addEventListener("selectionchange", refresh);
    return () => document.removeEventListener("selectionchange", refresh);
  }, [field]);

  function update() {
    const node = field.current!;
    onChange({ ...draft, text: node.innerText, content: { images, blocks: readBlocks(node) } });
  }
  function changeImages(next: string[]) {
    onChange({ ...draft, content: { images: next, blocks: draft.content?.blocks ?? (draft.text ? [draft.text] : []) } });
  }
  async function addImage(file: File) {
    loading(true);
    try {
      const url = await stickerImage(file);
      changeImages([...images, url]);
    } catch (error) {
      report(error instanceof Error && error.message ? error.message : "이미지를 불러올 수 없습니다.");
    } finally {
      loading(false);
    }
  }
  return <>
    {images.length > 0 && <Images images={images} remove={i => changeImages(images.filter((_, j) => j !== i))} disabled={disabled} />}
    <div className="duty-sticker-text" role="textbox" aria-label="스티커 메모 내용" aria-multiline="true"
      ref={field} contentEditable={!disabled} aria-disabled={disabled} onInput={update}
      onDrop={event => event.preventDefault()} onPaste={event => {
        event.preventDefault();
        const text = event.clipboardData.getData("text/plain");
        if (text) document.execCommand("insertText", false, text);
      }} />
    <div className="duty-sticker-tools" role="group" aria-label="메모 서식">
      {formats.map(([command, label, icon]) => <button key={command} type="button" title={label} aria-label={label}
        aria-pressed={pressed.includes(command)} disabled={disabled} onMouseDown={event => event.preventDefault()}
        onClick={() => {
          field.current?.focus();
          document.execCommand(command);
          setPressed(formats.map(([cmd]) => cmd).filter(cmd => document.queryCommandState(cmd)));
        }}>{icon}</button>)}
      <button type="button" aria-label="이미지 추가" title={images.length >= 4 ? "이미지는 최대 4장까지 추가할 수 있습니다" : "이미지 추가"}
        disabled={disabled || images.length >= 4} onClick={() => picker.current?.click()}>
        <svg width="18" height="18" viewBox="0 0 18 18" stroke="currentColor" fill="none" aria-hidden="true">
          <rect x="1.5" y="3" width="15" height="12" rx="1" /><circle cx="6" cy="7" r="1.3" />
          <path d="m2 14 4-4 2 2 4-5 4 5" />
        </svg>
      </button>
      <input hidden ref={picker} type="file" accept="image/png,image/jpeg,image/webp" onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = "";
        if (file) void addImage(file);
      }} />
    </div>
  </>;
}
