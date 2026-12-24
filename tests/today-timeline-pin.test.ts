import { afterEach, expect, test, vi } from "vitest";
import { attachTodayPin } from "../src/today-timeline-pin";

afterEach(() => vi.unstubAllGlobals());

function fixture() {
  const controller = new AbortController();
  const onClosed = vi.fn();
  const observe = vi.fn();
  const disconnect = vi.fn();
  vi.stubGlobal("MutationObserver", class {
    observe = observe;
    disconnect = disconnect;
  });
  const home = { isConnected: true, append: (node: { parentElement: unknown }) => { node.parentElement = home; } };
  const panel = { parentElement: home };
  const body = {
    classList: { add: vi.fn() },
    append: vi.fn((node: { parentElement: unknown }) => { node.parentElement = body; }),
  };
  const head = { append: vi.fn() };
  const close = vi.fn();
  const child = Object.assign(new EventTarget(), {
    document: Object.assign(new EventTarget(), { documentElement: {}, body, head, createElement: () => ({}), hidden:false }),
    focus:vi.fn(),
    close, closed: false,
  });
  const requestWindow = vi.fn(async () => child);
  const owner = {
    innerWidth: 390, screen: { availHeight: 820 }, isSecureContext: true,
    setTimeout, clearTimeout,
    documentPictureInPicture: { requestWindow },
  };
  vi.stubGlobal("window", Object.assign(owner, { top: owner }));
  vi.stubGlobal("document", Object.assign(new EventTarget(), { head: { querySelectorAll: () => [] }, hidden:false }));
  vi.stubGlobal("location", new URL("https://example.org/?view=common-staff-duties"));
  const pin = () => attachTodayPin(home as unknown as HTMLElement, panel as unknown as HTMLElement, controller.signal, onClosed);
  return { pin, child, owner, panel, home, body, head, controller, requestWindow, close, onClosed, observe, disconnect };
}

test("고정 창에서 기존 타임라인 하나를 사용하고 닫으면 원래 위치로 돌려보낸다", async () => {
  const f = fixture();
  await expect(f.pin()).resolves.toBe(true);
  expect(f.requestWindow).toHaveBeenCalledWith({ width: 390, height: 720 });
  expect(f.panel.parentElement).toBe(f.body);
  expect(f.observe).toHaveBeenCalledWith(f.body, expect.objectContaining({ childList: true, subtree: true }));
  f.child.dispatchEvent(new Event("pagehide"));
  expect(f.disconnect).toHaveBeenCalledTimes(1);
  expect(f.panel.parentElement).toBe(f.home);
  expect(f.onClosed).toHaveBeenCalledTimes(1);
  f.controller.abort();
  expect(f.close).not.toHaveBeenCalled();
});

test("고정 창에서 외부 스타일시트 로딩 없이 타임라인 디자인을 적용하고 앱 경로로 글꼴을 찾는다", async () => {
  const f = fixture();
  await f.pin();
  expect(f.head.append.mock.calls).toEqual([
    [{ href: "https://example.org/" }],
    [{ textContent: expect.stringContaining(".today-timeline") }],
  ]);
  expect(f.head.append.mock.calls[1][0].textContent).toContain(".tt-switch");
  f.controller.abort();
});

test("사용자가 고정을 해제하거나 권한이 사라지면 고정 창도 한 번만 닫는다", async () => {
  const f = fixture();
  await f.pin();
  f.controller.abort();
  f.child.dispatchEvent(new Event("pagehide"));
  expect(f.close).toHaveBeenCalledTimes(1);
  expect(f.onClosed).not.toHaveBeenCalled();
  expect(f.panel.parentElement).toBe(f.home);
});

test("창을 여는 도중 화면을 떠나면 지연된 창에 업무를 표시하지 않는다", async () => {
  const f = fixture();
  const opening = f.pin();
  f.controller.abort();
  await expect(opening).resolves.toBe(false);
  expect(f.body.append).not.toHaveBeenCalled();
  expect(f.close).toHaveBeenCalledOnce();
});

test("지원되지 않거나 고정을 거부한 브라우저에서는 기본 화면을 유지한다", async () => {
  const f = fixture();
  f.owner.isSecureContext = false;
  await expect(f.pin()).resolves.toBe(false);
  expect(f.requestWindow).not.toHaveBeenCalled();
  f.owner.isSecureContext = true;
  f.requestWindow.mockRejectedValueOnce(new Error("NotAllowedError"));
  await expect(f.pin()).rejects.toThrow("NotAllowedError");
  expect(f.panel.parentElement).toBe(f.home);
  expect(f.body.append).not.toHaveBeenCalled();
});
