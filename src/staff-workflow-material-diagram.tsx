import { useEffect, useRef, type ReactNode } from "react";
import { staffWorkflowOriginalKey, type StageReference } from "./staff-workflow-files-api";

type Drop = { link?: (stepKey: string) => void; unlink?: () => void };
type MaterialBoxProps = Drop & {
  label: string; title: string; disabled?: boolean;
  onOpen: (opener: HTMLButtonElement) => void; children: ReactNode;
};

// The drag exists only inside its own editor. Neither file identifiers nor
// permissions can be supplied by an external drag or another open drawer.
function startTransfer(box: HTMLElement, actions: () => Drop) {
  const board = box.closest<HTMLElement>("[data-material-board]") ?? box.closest<HTMLElement>(".sw-composer-steps,.swr-saved")!;
  let over: HTMLElement | undefined;
  board.dataset.materialDrag = actions().unlink ? "linked" : "file";

  function highlight(node?: HTMLElement) {
    if (over === node) return;
    if (over) delete over.dataset.materialOver;
    over = node;
    if (over) over.dataset.materialOver = "true";
  }
  function target(node: EventTarget | null) {
    const slot = node instanceof Element && node.closest<HTMLElement>("[data-stage-target],[data-material-unlink]");
    if (!slot || !board.contains(slot) || slot.matches(":disabled")) return;
    if (slot.hasAttribute("data-material-unlink") ? actions().unlink : actions().link) return slot;
  }
  function move(node: EventTarget | null) {
    highlight(target(node));
    return over;
  }
  function dragOver(event: DragEvent) {
    if (!move(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) event.dataTransfer.dropEffect = over?.dataset.stageTarget ? "copy" : "move";
  }
  function finish(node?: EventTarget | null) {
    const slot = target(node ?? null);
    board.removeEventListener("dragover", dragOver);
    board.removeEventListener("drop", drop);
    highlight();
    delete board.dataset.materialDrag;
    if (!slot || !box.isConnected) return;
    if (slot.dataset.stageTarget) actions().link?.(slot.dataset.stageTarget);
    else actions().unlink?.();
  }
  function drop(event: DragEvent) {
    event.preventDefault();
    event.stopPropagation();
    finish(event.target);
  }
  board.addEventListener("dragover", dragOver);
  board.addEventListener("drop", drop);
  return { move, finish };
}

export function MaterialBox({label, title, disabled, onOpen, link, unlink, children}: MaterialBoxProps) {
  const transfer = useRef<ReturnType<typeof startTransfer> | undefined>(undefined);
  const finger = useRef<{ x: number; y: number; id: number } | undefined>(undefined);
  const actions = useRef<Drop>({});
  actions.current = disabled ? {} : { link, unlink };
  const draggable = !!(link || unlink) && !disabled;
  const stop = (node?: Element | null) => {
    transfer.current?.finish(node);
    transfer.current = undefined;
    finger.current = undefined;
  };
  useEffect(() => () => stop(), []);
  return <div className="swr-box" draggable={draggable}
    onDragStart={event => {
      if (!draggable) { event.preventDefault(); return; }
      event.stopPropagation();
      event.dataTransfer.effectAllowed = "copyMove";
      event.dataTransfer.setData("application/x-workflow-material", "box");
      transfer.current = startTransfer(event.currentTarget, () => actions.current);
    }}
    onDragEnd={() => stop()}>
    {draggable && <span aria-hidden="true" className="swr-grab" title={unlink ? "끌어서 연결 해제" : "단계로 끌어 연결"}
      onPointerDown={event => {
        if (event.pointerType === "mouse" || !event.isPrimary) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        finger.current = { x:event.clientX, y:event.clientY, id:event.pointerId };
      }}
      onPointerMove={event => {
        const start = finger.current;
        if (start?.id !== event.pointerId || Math.hypot(start.x-event.clientX, start.y-event.clientY)<5) return;
        transfer.current ??= startTransfer(event.currentTarget, () => actions.current);
        transfer.current.move(document.elementFromPoint(event.clientX,event.clientY));
      }}
      onPointerUp={event => {
        if (finger.current?.id === event.pointerId) stop(document.elementFromPoint(event.clientX,event.clientY));
      }}
      onPointerCancel={() => stop()} onLostPointerCapture={() => { if (finger.current) stop(); }} /> }
    <button type="button" disabled={disabled} title={title} aria-label={label} onClick={e => onOpen(e.currentTarget)}>
      {children}
    </button>
  </div>;
}

type DiagramProps<T> = {
  rows: readonly T[];
  stages: readonly { key: string; title: string }[];
  disabled?: boolean;
  open: (row: T, opener: HTMLButtonElement) => void;
  remove?: (row: T) => void;
  connect?: (row: T, key: string) => void;
};

export function MaterialDiagram<T extends StageReference>({rows, stages, disabled, open, remove, connect}: DiagramProps<T>) {
  if (!rows.length) return null;
  return <div className="swr-diagram" role="group" aria-label="단계별 연결 자료">
    <div className="swr-edges">
      {rows.map(row => {
        const stage = stages.find(step => step.key === row.stepKey);
        if (!stage) return null;
        const name = row.file.name;
        return <div className="swr-edge" key={row.stepKey + "/" + staffWorkflowOriginalKey(row.file)}>
          <MaterialBox title={name + " · " + row.sourceTitle} label={"원본 보기 · " + name + " · " + stage.title}
            disabled={disabled} onOpen={opener => open(row, opener)}
            link={connect && (key => connect(row, key))} unlink={remove && (() => remove(row))}>
            <strong>{name}</strong>
          </MaterialBox>
          <span className="swr-wire" aria-hidden="true" />
          <span className="swr-target" title={stage.title} data-stage-target={stage.key}>{stage.title || "새 단계"}</span>
          {remove && <button type="button" disabled={disabled} className="swr-break" title="연결 해제" data-material-unlink=""
            aria-label={name + " 단계 연결 해제"} onClick={() => remove(row)}>해제</button>}
        </div>;
      })}
    </div>
    {remove && <div className="swr-unlink-zone" data-material-unlink="">여기에 놓아 연결 해제</div>}
  </div>;
}
