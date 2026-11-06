// Local integration policy. Navigation and zoom remain available in read-only mode.
const params = new URLSearchParams(location.search);
const session = params.get('hostSession');
let readOnly = params.get('hostReadOnly') === '1';

export function hwasunReadOnly(): boolean { return readOnly; }
export function hwasunCommandAllowed(id: string): boolean {
  return !readOnly || id.startsWith('view:')
    || ['edit:goto', 'edit:copy', 'edit:select-all', 'file:about'].includes(id);
}

function apply() {
  document.documentElement.dataset.hwasunReadOnly = String(readOnly);
  const input = document.querySelector<HTMLElement>('[aria-label="문서 편집 입력"]');
  input?.setAttribute('aria-readonly', String(readOnly));
}

export function installHwasunHostPolicy(): void {
  apply();
  const style = document.createElement('style');
  style.textContent = '[data-hwasun-read-only="true"] #style-bar,[data-hwasun-read-only="true"] #icon-toolbar{opacity:.55;pointer-events:none}[data-hwasun-read-only="true"] #scroll-content{pointer-events:none}';
  document.head.appendChild(style);
  window.addEventListener('message', event => {
    if (event.source !== window.parent || event.origin !== location.origin || !session) return;
    const data = event.data;
    if (data?.type !== 'hwasun-document-readonly' || data.session !== session || typeof data.value !== 'boolean') return;
    readOnly = data.value;
    apply();
  });
  const block = (event: Event) => { event.preventDefault(); event.stopImmediatePropagation(); };
  for (const name of ['beforeinput', 'input', 'paste', 'cut', 'drop', 'compositionstart', 'compositionupdate', 'compositionend']) {
    document.addEventListener(name, event => {
      if (readOnly && !(event.target as Element | null)?.closest('.zoom-dialog,.goto-dialog-body')) block(event);
    }, true);
  }
  document.addEventListener('keydown', event => {
    if (!readOnly) return;
    const key = event.key.toLowerCase();
    const navigation = ['arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'pageup', 'pagedown', 'home', 'end', 'tab', 'escape'];
    if (navigation.includes(key) || ((event.ctrlKey || event.metaKey) && ['c', 'a'].includes(key))) return;
    // Editable zoom/Go-to dialogs affect the viewport only.
    if ((event.target as Element | null)?.closest('#status-bar,.zoom-dialog,.goto-dialog')) return;
    block(event);
  }, true);
  for (const name of ['pointerdown', 'mousedown', 'touchstart', 'click', 'dblclick', 'contextmenu']) {
    document.addEventListener(name, event => {
      if (!readOnly || !(event.target instanceof Element)) return;
      const target = event.target;
      // The scroll container itself remains available for scrollbar interactions; wheel is untouched.
      if (target.closest('#style-bar,#icon-toolbar,#h-ruler,#v-ruler')
        || (target.closest('#scroll-container') && target.id !== 'scroll-container')) block(event);
    }, true);
  }
}
