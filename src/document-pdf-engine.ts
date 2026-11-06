// Keep API, worker and viewer on Mozilla's matching legacy distribution.
// Its upstream polyfills support the Chromium version pinned by Playwright
// 1.56.1, which predates Map#getOrInsertComputed used throughout PDF.js 6.
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.mjs?url";
import "pdfjs-dist/legacy/web/pdf_viewer.css";
import "./document-pdf-engine.css";
import type { AnnotationEditorUIManager, PDFDocumentProxy } from "pdfjs-dist";
import type { PDFViewer } from "pdfjs-dist/legacy/web/pdf_viewer.mjs";

/** PDF forms and page annotations, not replacement of the existing page text. */
export interface PdfEditorHandle {
  export(): Promise<Uint8Array>;
  destroy(): void;
  setReadOnly(value: boolean): void;
}

export interface PdfEditorOptions {
  signal?: AbortSignal;
  readOnly?: boolean;
}

const abortError = () => new DOMException("문서 열기를 취소했습니다.", "AbortError");

/**
 * All PDF data is supplied as bytes. Only version-pinned, same-origin library
 * assets are fetched; document JavaScript, external links and attachments have
 * no execution/download manager. A copy is transferred to the PDF worker so the
 * caller's original bytes remain available for an unchanged original download.
 */
export async function mountPdfEditor(
  container: HTMLElement,
  bytes: Uint8Array,
  onChange: () => void,
  options: PdfEditorOptions = {},
): Promise<PdfEditorHandle> {
  if (options.signal?.aborted) throw abortError();
  // pdf_viewer consumes pdfjsLib, installed by the matching pdfjs-dist build.
  // Load it only after that build has evaluated and only on the PDF route.
  const { PDFViewer: Viewer, EventBus, PDFLinkService, GenericL10n } =
    await import("pdfjs-dist/legacy/web/pdf_viewer.mjs");
  if (options.signal?.aborted) throw abortError();
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

  const lifetime = new AbortController();
  const eventBus = new EventBus();
  const root = document.createElement("div");
  root.className = "document-pdf-editor";
  root.setAttribute("aria-label", "PDF 문서 편집기");
  const toolbar = document.createElement("div");
  toolbar.className = "document-pdf-toolbar";
  toolbar.setAttribute("role", "toolbar");
  toolbar.setAttribute("aria-label", "PDF 편집 도구");
  const viewBox = document.createElement("div");
  viewBox.className = "document-pdf-viewbox";
  const viewport = document.createElement("div");
  viewport.className = "document-pdf-viewport";
  viewport.tabIndex = 0;
  viewport.setAttribute("aria-label", "PDF 문서 페이지");
  const pages = document.createElement("div");
  pages.className = "pdfViewer";
  viewport.append(pages);
  viewBox.append(viewport);
  root.append(toolbar, viewBox);
  container.append(root);

  let destroyed = false;
  let viewer: PDFViewer | undefined;
  let pdfDocument: PDFDocumentProxy | undefined;
  let uiManager: AnnotationEditorUIManager | undefined;
  let modified = false;
  let suspended = false;
  const loadingTask = pdfjs.getDocument({
    data: bytes.slice(),
    cMapUrl: `${import.meta.env.BASE_URL}pdfjs-assets/cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${import.meta.env.BASE_URL}pdfjs-assets/standard_fonts/`,
    wasmUrl: `${import.meta.env.BASE_URL}pdfjs-assets/wasm/`,
    iccUrl: `${import.meta.env.BASE_URL}pdfjs-assets/iccs/`,
    // v6 removed the former isEvalSupported/JIT option; the embed never
    // creates PDFScriptingManager or ships the QuickJS scripting runtime.
    enableXfa: false,
    useWorkerFetch: true,
    // The host surfaces a bounded error instead of logging document details.
    verbosity: pdfjs.VerbosityLevel.ERRORS,
  });
  const l10n = new GenericL10n(undefined); // embedded fallback, no external locale URL
  const linkService = new PDFLinkService({ eventBus });
  linkService.externalLinkEnabled = false;
  const markChanged = () => {
    if (!destroyed && !options.readOnly && !suspended) {
      modified = true;
      onChange();
    }
  };
  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
    options.signal?.removeEventListener("abort", destroy);
    lifetime.abort();
    if (pdfDocument) {
      const storage = pdfDocument.annotationStorage;
      storage.onSetModified = null;
    }
    viewer?.setDocument(null);
    linkService.setDocument(null);
    uiManager = undefined;
    root.remove();
    void l10n.destroy();
    void loadingTask.destroy().catch(() => {});
  };
  options.signal?.addEventListener("abort", destroy, { once: true });
  const assertAlive = () => {
    if (destroyed || options.signal?.aborted) throw abortError();
  };

  const button = (text: string, action: () => void) => {
    const element = document.createElement("button");
    element.type = "button";
    element.textContent = text;
    element.addEventListener("click", action, { signal: lifetime.signal });
    toolbar.append(element);
    return element;
  };
  const pageLabel = document.createElement("span");
  pageLabel.className = "document-pdf-page-number";
  pageLabel.setAttribute("aria-live", "polite");
  const previousPage = button("이전 쪽", () => {
    if (viewer && viewer.currentPageNumber > 1) viewer.currentPageNumber--;
  });
  toolbar.append(pageLabel);
  const nextPage = button("다음 쪽", () => {
    if (viewer && viewer.currentPageNumber < viewer.pagesCount) viewer.currentPageNumber++;
  });
  const updatePage = () => {
    if (!viewer || destroyed) return;
    pageLabel.textContent = `${viewer.currentPageNumber} / ${viewer.pagesCount}쪽`;
    previousPage.disabled = viewer.currentPageNumber <= 1;
    nextPage.disabled = viewer.currentPageNumber >= viewer.pagesCount;
  };
  button("축소", () => {
    if (viewer) viewer.currentScale = Math.max(0.25, viewer.currentScale / 1.2);
  });
  button("확대", () => {
    if (viewer) viewer.currentScale = Math.min(4, viewer.currentScale * 1.2);
  });
  button("너비 맞춤", () => {
    if (viewer) viewer.currentScaleValue = "page-width";
  });

  const modeButtons = new Map<number, HTMLButtonElement>();
  let currentMode = pdfjs.AnnotationEditorType.NONE;
  let editActions: { undo: HTMLButtonElement; redo: HTMLButtonElement; remove: HTMLButtonElement } | undefined;
  const editingState = { undo: false, redo: false, remove: false };
  const editingBlocked = () => options.readOnly === true || suspended;
  const updateEditControls = () => {
    const blocked = editingBlocked();
    for (const [mode, control] of modeButtons) {
      control.disabled = blocked || !uiManager;
      control.setAttribute("aria-pressed", String(mode === currentMode));
    }
    if (editActions) {
      editActions.undo.disabled = blocked || !editingState.undo;
      editActions.redo.disabled = blocked || !editingState.redo;
      editActions.remove.disabled = blocked || !editingState.remove;
    }
  };
  if (!options.readOnly) {
    const modes = [
      ["선택·양식 입력", pdfjs.AnnotationEditorType.NONE],
      ["글상자", pdfjs.AnnotationEditorType.FREETEXT],
      ["펜", pdfjs.AnnotationEditorType.INK],
      ["형광펜", pdfjs.AnnotationEditorType.HIGHLIGHT],
    ] as const;
    for (const [label, mode] of modes) {
      const element = button(label, () => {
        if (!viewer || !uiManager || editingBlocked()) return;
        uiManager.commitOrRemove();
        viewer.annotationEditorMode = { mode };
        currentMode = mode;
        for (const [key, control] of modeButtons) control.setAttribute("aria-pressed", String(key === mode));
      });
      element.disabled = true;
      element.setAttribute("aria-pressed", String(mode === currentMode));
      modeButtons.set(mode, element);
    }
    const undo = button("실행 취소", () => { if (!editingBlocked()) uiManager?.undo(); });
    const redo = button("다시 실행", () => { if (!editingBlocked()) uiManager?.redo(); });
    const remove = button("선택 주석 삭제", () => { if (!editingBlocked()) uiManager?.delete(); });
    editActions = { undo, redo, remove };
    undo.disabled = redo.disabled = remove.disabled = true;
    eventBus.on("editingstateschanged", ({ details }: { details: Record<string, boolean> }) => {
      if (destroyed) return;
      if ("hasSomethingToUndo" in details) editingState.undo = details.hasSomethingToUndo;
      if ("hasSomethingToRedo" in details) editingState.redo = details.hasSomethingToRedo;
      if ("hasSelectedEditor" in details) editingState.remove = details.hasSelectedEditor;
      updateEditControls();
    }, { signal: lifetime.signal });
    // Mark text entry immediately, before a still-focused editor is committed.
    viewport.addEventListener("input", markChanged, { signal: lifetime.signal });
    viewport.addEventListener("change", markChanged, { signal: lifetime.signal });
  }
  eventBus.on("annotationeditoruimanager", ({ uiManager: manager }: { uiManager: AnnotationEditorUIManager }) => {
    if (destroyed) return;
    uiManager = manager;
    updateEditControls();
  }, { signal: lifetime.signal });
  // PDF.js also installs document-level paste/drop listeners. Stop mutation
  // gestures at this embed boundary while locked, including on blank viewport
  // space. The outer scroll viewport and navigation toolbar stay interactive.
  for (const type of ["beforeinput", "paste", "cut", "drop", "dragover"]) {
    root.addEventListener(type, event => {
      if (!editingBlocked()) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, { capture: true, signal: lifetime.signal });
  }
  // Its image-drop listener is document-global even in NONE mode. A drop
  // outside the viewport must not mutate the last active, now-locked page.
  for (const type of ["drop", "dragover"]) {
    document.addEventListener(type, event => {
      if (!uiManager || !editingBlocked()) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, { capture: true, signal: lifetime.signal });
  }
  root.addEventListener("keydown", event => {
    if (!editingBlocked()) return;
    const key = event.key.toLowerCase();
    if (["backspace", "delete"].includes(key) || (event.ctrlKey || event.metaKey) && ["x", "v", "z", "y"].includes(key)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, { capture: true, signal: lifetime.signal });
  eventBus.on("pagechanging", updatePage, { signal: lifetime.signal });
  // The library disables ordinary URI links; also block file-attachment links,
  // launch actions and document-generated anchors at the host boundary.
  viewport.addEventListener("click", event => {
    if ((event.target as Element | null)?.closest("a")) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, { capture: true, signal: lifetime.signal });

  try {
    pdfDocument = await loadingTask.promise;
    assertAlive();
    if (pdfDocument.numPages > 500) throw new Error("PDF는 한 파일에 500쪽까지 열 수 있습니다. 문서를 나누어 업로드해 주세요.");
    // Typings in pdfjs-dist declare these callbacks as null despite their public
    // runtime function contract. Keep the cast limited to the callback field.
    (pdfDocument.annotationStorage as unknown as { onSetModified: (() => void) | null }).onSetModified = markChanged;
    viewer = new Viewer({
      container: viewport,
      viewer: pages,
      eventBus,
      linkService,
      l10n,
      annotationMode: options.readOnly ? pdfjs.AnnotationMode.ENABLE : pdfjs.AnnotationMode.ENABLE_FORMS,
      annotationEditorMode: options.readOnly ? pdfjs.AnnotationEditorType.DISABLE : pdfjs.AnnotationEditorType.NONE,
      imageResourcesPath: `${import.meta.env.BASE_URL}pdfjs-assets/images/`,
      enablePermissions: true,
      enableAutoLinking: false,
      maxCanvasPixels: 12_000_000,
      // No PDFScriptingManager: PDF JavaScript never runs.
      ...{ abortSignal: lifetime.signal },
    });
    linkService.setViewer(viewer);
    linkService.setDocument(pdfDocument);
    const ready = new Promise<void>((resolve, reject) => {
      eventBus.on("pagesinit", () => resolve(), { once: true, signal: lifetime.signal });
      lifetime.signal.addEventListener("abort", () => reject(abortError()), { once: true });
    });
    viewer.setDocument(pdfDocument);
    // pagesPromise rejects initialization failures, but normally waits for lazy
    // pages; pagesinit is the usable point for this embedded editor.
    await Promise.race([ready, viewer.pagesPromise!]);
    assertAlive();
    viewer.currentScaleValue = "page-width";
    updatePage();
    await l10n.translate(root);
    assertAlive();
    return {
      async export() {
        assertAlive();
        uiManager?.commitOrRemove();
        const result = modified || pdfDocument!.annotationStorage.size > 0
          ? await pdfDocument!.saveDocument()
          : await pdfDocument!.getData();
        assertAlive();
        return result;
      },
      destroy,
      setReadOnly(value) {
        assertAlive();
        if (value) {
          // Commit the focused annotation before locking, retaining the actual
          // working bytes for export. Removing selection and editing mode also
          // stops PDF.js's document-level undo/delete keyboard handling.
          uiManager?.commitOrRemove();
          uiManager?.unselectAll();
          if (viewer && uiManager) viewer.annotationEditorMode = { mode: pdfjs.AnnotationEditorType.NONE };
          currentMode = pdfjs.AnnotationEditorType.NONE;
          if (document.activeElement instanceof HTMLElement && pages.contains(document.activeElement)) document.activeElement.blur();
        }
        suspended = value;
        // A read-only initial mount never gains form/editor permissions. A
        // dynamic lock makes the page subtree (including later lazy pages)
        // inert, while its enclosing scroll viewport and page/zoom controls
        // remain usable. Initial read-only pages have no editable form layer.
        pages.inert = value && !options.readOnly;
        updateEditControls();
      },
    };
  } catch (error) {
    destroy();
    throw error;
  }
}
