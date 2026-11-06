import { createEditor, type RhwpEditor } from '@rhwp/editor';

export interface HangulEditorHandle {
  export(): Promise<Uint8Array>;
  markSaved(): Promise<void>;
  setReadOnly(readOnly: boolean): void;
  destroy(): void;
}

export interface HangulEditorOptions {
  signal?: AbortSignal;
  readOnly?: boolean;
}

const MOUNT_TIMEOUT_MS = 90_000;

/** Loads actual bytes into a locally built editor. No document is sent to the upstream demo. */
export async function mountHangulEditor(
  container: HTMLElement,
  bytes: Uint8Array,
  filename: string,
  onChange: () => void,
  options: HangulEditorOptions = {},
): Promise<HangulEditorHandle> {
  const format = filename.toLowerCase().endsWith('.hwpx') ? 'hwpx'
    : filename.toLowerCase().endsWith('.hwp') ? 'hwp' : null;
  if (!format || bytes.byteLength === 0) throw new Error('HWP 또는 HWPX 문서를 선택해 주세요.');
  if (options.signal?.aborted) throw new DOMException('문서 열기가 취소되었습니다.', 'AbortError');
  const session = crypto.randomUUID();
  const studioUrl = new URL('/document-editor/index.html', location.origin);
  studioUrl.searchParams.set('chrome', 'embed');
  studioUrl.searchParams.set('hostSession', session);
  studioUrl.searchParams.set('hostReadOnly', options.readOnly ? '1' : '0');
  let editor: RhwpEditor | null = null;
  let ownedFrame: HTMLIFrameElement | null = null;
  let destroyed = false;
  let loaded = false;
  let readOnly = options.readOnly === true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const mutation = (event: MessageEvent<unknown>) => {
    if (!loaded || destroyed || readOnly || event.origin !== location.origin
      || event.source !== editor?.element.contentWindow) return;
    const data = event.data as { type?: unknown; session?: unknown } | null;
    if (data?.type === 'hwasun-document-mutated' && data.session === session) onChange();
  };
  window.addEventListener('message', mutation);
  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
    loaded = false;
    if (timer) clearTimeout(timer);
    window.removeEventListener('message', mutation);
    options.signal?.removeEventListener('abort', abort);
    editor?.destroy();
    // Also clear an iframe created before the SDK's async initialization completed.
    ownedFrame?.remove();
  };
  let rejectAbort: (reason: unknown) => void = () => {};
  const abort = () => {
    destroy();
    rejectAbort(new DOMException('문서 열기가 취소되었습니다.', 'AbortError'));
  };
  options.signal?.addEventListener('abort', abort, { once: true });
  try {
    await Promise.race([
      (async () => {
        const previousFrames = new Set(Array.from(container.querySelectorAll('iframe')));
        const pending = createEditor(container, {
          studioUrl: studioUrl.href, renderer: 'canvas2d',
          requestTimeoutMs: 60_000, handshakeTimeoutMs: 3_000,
        });
        const frame = Array.from(container.querySelectorAll('iframe')).find(item => !previousFrames.has(item));
        ownedFrame = frame ?? null;
        if (frame) {
          frame.title = '업로드한 한글 문서 편집기';
          frame.referrerPolicy = 'no-referrer';
          // No popups, new windows, form submissions, downloads or top navigation.
          frame.setAttribute('sandbox', 'allow-scripts allow-same-origin');
        }
        const instance = await pending;
        if (destroyed) { instance.destroy(); return; }
        editor = instance;
        await instance.loadFile(new Uint8Array(bytes), filename, { suppressDialogs: true });
        if (destroyed) { instance.destroy(); return; }
        loaded = true;
      })(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('문서 편집기를 열지 못했습니다. 다시 열어 주세요.')), MOUNT_TIMEOUT_MS);
      }),
      new Promise<never>((_, reject) => { rejectAbort = reject; }),
    ]);
    if (!loaded || !editor) throw new Error('문서 편집기가 닫혔습니다.');
    if (timer) clearTimeout(timer);
    const instance: RhwpEditor = editor;
    return {
      async export() {
        if (destroyed) throw new Error('문서 편집기가 닫혔습니다.');
        try {
          const result = format === 'hwpx' ? await instance.exportHwpx() : await instance.exportHwp();
          if (destroyed || result.byteLength === 0) throw new Error('empty export');
          return new Uint8Array(result);
        } catch (error) {
          const lossNotice = '문서 일부를 보존할 수 없어 저장을 중단했습니다. 원본을 내려받아 한글에서 확인해 주세요.';
          throw new Error(error instanceof Error && error.message === lossNotice ? lossNotice : '편집본을 만들지 못했습니다. 원본은 보관되어 있습니다.');
        }
      },
      async markSaved() {
        if (!destroyed) await instance.notifySaved(filename);
      },
      setReadOnly(value) {
        readOnly = value;
        instance.element.contentWindow?.postMessage({ type: 'hwasun-document-readonly', session, value }, location.origin);
        instance.element.setAttribute('aria-label', value ? '한글 문서 읽기 전용' : '한글 문서 편집');
      },
      destroy,
    };
  } catch {
    destroy();
    if (options.signal?.aborted) throw new DOMException('문서 열기가 취소되었습니다.', 'AbortError');
    // Parser diagnostics may include document text, so errors remain private to the engine.
    throw new Error('이 한글 문서를 열지 못했습니다. 파일 형식·암호·손상 여부를 확인해 주세요. 원본은 보관되어 있습니다.');
  }
}
