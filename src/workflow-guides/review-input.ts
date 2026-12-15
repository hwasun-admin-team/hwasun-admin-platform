import "./review-input.css";

/** A calculation never submits a form, reads the clipboard or serializes the entered rows. */
export function bindReviewInput(card: HTMLDetailsElement, live: () => boolean,
  sampleText: string, refresh: (example: boolean) => void) {
  const input = card.querySelector<HTMLTextAreaElement>("textarea")!;
  const sample = card.querySelector<HTMLButtonElement>("[data-check-sample]")!;
  const clear = card.querySelector<HTMLButtonElement>("[data-check-clear]")!;
  const errors = card.querySelector<HTMLElement>("[data-check-errors]")!;
  const status = card.querySelector<HTMLElement>("[data-check-notice]")!;
  const actions = card.querySelector<HTMLElement>(".table-check-actions")!;
  const keepActionsVisible = () => {
    if (!live() || !card.open) return;
    const menu = document.querySelector<HTMLElement>(".admin-mobile-nav")?.getBoundingClientRect();
    const viewport = window.visualViewport;
    const bottom = viewport ? viewport.height + viewport.offsetTop : innerHeight;
    const limit = menu?.height ? Math.min(menu.top, bottom) : bottom;
    if (actions.getBoundingClientRect().bottom > limit - 8)
      (status.textContent ? input : card).scrollIntoView({ block: "start", behavior: "instant" });
  };
  const render = (example: boolean) => {
    if (!live()) return;
    clear.hidden = !input.value;
    sample.hidden = !!input.value;
    refresh(example);
  };
  errors.onclick = event => {
    const line = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-check-line]")?.dataset.checkLine : null;
    if (!live() || !line) return;
    const rows = input.value.split("\n");
    const index = Number(line) - 1;
    if (rows[index] === undefined) return;
    const start = rows.slice(0, index).reduce((n, row) => n + row.length + 1, 0);
    input.focus({ preventScroll: true });
    input.scrollIntoView({ block: "center" });
    input.setSelectionRange(start, start + rows[index].length);
  };
  card.ontoggle = keepActionsVisible;
  input.oninput = () => {
    const firstResult = !status.textContent && !!input.value;
    render(false);
    if (firstResult) keepActionsVisible();
  };
  clear.onclick = () => {
    if (!live()) return;
    input.value = "";
    render(false);
    input.focus();
  };
  sample.onclick = () => {
    if (!live() || input.value) return;
    input.value = sampleText;
    render(true);
    status.tabIndex = -1;
    status.focus({ preventScroll: true });
    keepActionsVisible();
  };
  render(false);
}
