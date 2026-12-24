import type { createDotAdjustmentNoticeApi, DotAdjustmentNotice } from "./staff-dot-adjustments";
import { adjustmentFeed, isTransferOffer, offerSchedule } from "./dot-adjustment-notices";
import { dotAssignmentChanged } from "./workflow-dot-assignment-events";
import { SharedDutyError } from "./shared-staff-duty-api";
import { getWorkReceipt, respondToWork, subscribeWorkReceipts } from "./work-receipts";
import "./dot-offer-dialog.css";

// The calendar, bell and popups share one scoped, short-lived prompt. The
// candidate may respond using the notice but cannot open the underlying plan.
export function bindTransferOffers(scope: string, active: () => boolean, api: ReturnType<typeof createDotAdjustmentNoticeApi>) {
  const drafts = new Map<string, string>();
  const find = (id: string) => adjustmentFeed.read(scope).find(item => item.id === id && isTransferOffer(item));
  let current: HTMLDialogElement | undefined;
  let reconcile: (() => void) | undefined;

  function open(event: Event) {
    if (!active() || current || !(event instanceof CustomEvent)) return;
    const offer = find(event.detail);
    if (offer) prompt(offer);
  }

  function prompt(offer: DotAdjustmentNotice) {
    const dialog = document.createElement("dialog");
    dialog.className = "dot-offer";
    dialog.setAttribute("aria-labelledby", "dot-offer-heading");
    dialog.innerHTML = `
      <header><div><small>점 업무 · 인계 요청</small><h2 id="dot-offer-heading">인계 요청 확인</h2></div>
        <button type="button" aria-label="인계 요청 닫기" autofocus>×</button>
      </header>
      <section>
        <h3></h3>
        <dl>
          <div><dt>협조 일정</dt><dd></dd></div>
          <div><dt>현재 담당</dt><dd></dd></div>
          <div><dt>요청자</dt><dd></dd></div>
          <div><dt>승인자</dt><dd></dd></div>
        </dl>
        <p class="dot-offer-effect"></p>
        <div class="dot-offer-ack" hidden>
          <p aria-live="polite"></p>
          <div>
            <button type="button" data-ack>봤어요</button>
            <button type="button" data-later>내일 다시 알림</button>
          </div>
        </div>
        <label hidden>거절 사유 (필수)<textarea maxlength="500" rows="3" placeholder="맡기 어려운 이유를 적어 주세요."></textarea>
          <small>요청자와 현재 담당자에게 전달됩니다.</small>
        </label>
        <p role="alert" hidden></p>
        <p role="status" hidden></p>
      </section>
      <footer>
        <button type="button" data-back>나중에</button>
        <button type="button" data-no>거절</button>
        <button type="button" data-yes>인계 수락</button>
      </footer>`;
    const button = (selector:string) => dialog.querySelector<HTMLButtonElement>(selector)!;
    const close = button("header button"), back = button("[data-back]"), no = button("[data-no]"), yes = button("[data-yes]");
    const ack = button("[data-ack]"), later = button("[data-later]");
    const receiptBox = dialog.querySelector<HTMLElement>(".dot-offer-ack")!;
    const receipt = () => getWorkReceipt("offer",offer.id,undefined,offer.candidateId);
    const stamp = (ts:string) => new Date(ts).toLocaleString("ko-KR",{
      timeZone:"Asia/Seoul",month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit",hourCycle:"h23",
    });
    const effect = dialog.querySelector<HTMLElement>(".dot-offer-effect")!;
    const reason = dialog.querySelector("textarea")!;
    const status = dialog.querySelector<HTMLElement>('[role="status"]')!;
    const alert = dialog.querySelector<HTMLElement>('[role="alert"]')!;
    let refusing = false, busy = false, done = false;
    let editingReason = false;
    dialog.querySelector("h3")!.textContent = offer.title;
    const facts = [offerSchedule(offer), offer.senderName, offer.reviewerName,
      offer.offeredByName !== offer.reviewerName && offer.offeredByName];
    dialog.querySelectorAll("dd").forEach((node, i) => {
      node.textContent = facts[i] || "";
      node.parentElement!.hidden = !facts[i];
    });
    if (offer.startOn && offer.dueOn && offer.startOn !== offer.dueOn) {
      const date = (value:string) => {
        const time = document.createElement("time");
        time.dateTime = time.textContent = value;
        return time;
      };
      dialog.querySelector("dd")!.replaceChildren(date(offer.startOn), " ~ ", date(offer.dueOn));
    }
    reason.value = drafts.get(offer.id) ?? "";
    refusing = !!reason.value;

    function render() {
      if (current !== dialog) return;
      const latest = find(offer.id);
      const stale = !latest || latest.revision !== offer.revision || latest.canRespond !== offer.canRespond ||
        latest.transferBlocked !== offer.transferBlocked;
      const allow = !done && !stale && offer.canRespond;
      const row = receipt();
      receiptBox.hidden = !allow || refusing || !row?.canRespond || row.done;
      ack.hidden = !!row?.seenAt;
      later.hidden = !row?.canDefer;
      ack.disabled = later.disabled = busy;
      receiptBox.querySelector("p")!.textContent = row?.seenAt
        ? "확인 " + stamp(row.seenAt) + " · 수락 전" + (row.remindAt
          ? (Date.parse(row.remindAt)>Date.now() ? " · 다음 알림 " : " · 응답 시각 지남 ") + stamp(row.remindAt) : "")
        : "‘봤어요’로 확인만 알리면 3시간 뒤에 다시 알려 드립니다." +
          (row?.canDefer ? " 내일로 한 번 미룰 수 있어요." : " 마감이 가까워 내일로 미룰 수 없습니다.");
      reason.parentElement!.hidden = !allow || !refusing;
      reason.disabled = busy;
      yes.hidden = !allow || refusing || !!offer.transferBlocked;
      no.hidden = !allow;
      no.disabled = busy || (refusing && !reason.value.trim());
      no.textContent = refusing ? "거절 사유 보내기" : "거절";
      editingReason = !!allow && refusing;
      back.textContent = editingReason ? "이전" : "닫기";
      back.disabled = close.disabled = yes.disabled = busy;
      effect.hidden = done;
      effect.textContent = stale ? "인계 상태가 바뀌었습니다. 최신 알림을 확인해 주세요."
        : !offer.canRespond ? "조회 권한만 있어 응답할 수 없습니다. 요청자에게 문의해 주세요."
        : offer.transferBlocked ? "현재 담당자가 이미 제출한 내용이나 파일이 있습니다. 제출을 회수한 뒤에 수락할 수 있습니다."
        : refusing ? "거절해도 현재 담당자와 일정은 그대로 유지됩니다."
        : "수락하면 내가 이 점 업무를 맡고 요청자와 현재 담당자에게 알려집니다. 응답 전까지는 현재 담당자가 계속 맡습니다.";
      if (busy) effect.textContent = "응답을 저장하고 있습니다.";
    }

    async function acknowledge(action: "seen" | "tomorrow") {
      const row = receipt();
      if (busy || done || refusing || !active() || !row?.canRespond || row.done ||
        (action === "tomorrow" ? !row.canDefer : !!row.seenAt) || find(offer.id)?.revision !== offer.revision) return;
      busy = true;
      alert.hidden = true;
      render();
      try {
        await respondToWork(row,action);
      } catch {
        alert.textContent = "확인이나 알림 시간을 저장하지 못했습니다. 현재 요청을 확인하고 다시 시도해 주세요.";
        alert.hidden = false;
      } finally {
        busy = false;
        if (current === dialog && active()) {
          render();
          if (!alert.hidden) (action === "seen" ? ack : later).focus();
          else back.focus();
        }
      }
    }
    ack.onclick = () => void acknowledge("seen");
    later.onclick = () => void acknowledge("tomorrow");

    async function send(action: "accept" | "refuse") {
      const text = action === "refuse" ? reason.value.trim() : "";
      if (busy || done || !active() || !offer.canRespond || (action === "refuse" ? !text : offer.transferBlocked)) return;
      busy = true;
      alert.hidden = true;
      render();
      try {
        await api.respondToOffer(offer, action, text);
        if (!active() || current !== dialog) return;
        done = true;
        drafts.delete(offer.id);
        status.textContent = action === "accept"
          ? "인계를 수락했습니다. 이제 내 담당입니다. 협조함에서 업무를 확인하세요."
          : "거절 사유를 전달했습니다. 현재 담당자가 계속 맡습니다.";
        status.hidden = false;
      } catch (error) {
        if (!active() || current !== dialog) return;
        alert.textContent = error instanceof SharedDutyError ? error.message : "응답을 저장하지 못했습니다. 다시 시도해 주세요.";
        alert.hidden = false;
      } finally {
        busy = false;
        if (current === dialog && active()) {
          render();
          if (done) back.focus();
          window.dispatchEvent(new Event(dotAssignmentChanged));
        }
      }
    }

    reason.oninput = () => {
      if (reason.value) drafts.set(offer.id,reason.value);
      else drafts.delete(offer.id);
      render();
    };
    no.onclick = () => {
      if (refusing) void send("refuse");
      else { refusing = true; render(); reason.focus(); }
    };
    yes.onclick = () => void send("accept");
    back.onclick = () => {
      if (editingReason) { refusing = false; render(); no.focus(); }
      else dialog.close();
    };
    close.onclick = () => dialog.close();
    dialog.oncancel = event => { if (busy) event.preventDefault(); };
    dialog.onclose = () => {
      dialog.remove();
      current = undefined;
      reconcile = undefined;
    };
    current = dialog;
    reconcile = render;
    render();
    document.body.append(dialog);
    dialog.showModal();
  }

  window.addEventListener("workflow-dot-offer-open", open);
  const stopReceipts = subscribeWorkReceipts(() => reconcile?.());
  const unsubscribe = adjustmentFeed.subscribe(() => {
    for (const id of drafts.keys()) if (!find(id)) drafts.delete(id);
    reconcile?.();
  });
  return () => {
    window.removeEventListener("workflow-dot-offer-open", open);
    stopReceipts();
    unsubscribe();
    current?.remove();
    current = undefined;
    drafts.clear();
  };
}
