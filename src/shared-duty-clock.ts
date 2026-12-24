// The authenticated React tree stays in its original tab when Today is pinned.
// Schedule each clock in the visible window so a background tab cannot delay midnight.
let pin: Window | undefined;
const clocks = new Set<() => void>();

function onWake(host: Window, sync: () => void) {
  const doc = host.document;
  host.addEventListener("focus", sync);
  host.addEventListener("pageshow", sync);
  doc.addEventListener("visibilitychange", sync);
  doc.addEventListener("resume", sync);
  return () => {
    host.removeEventListener("focus", sync);
    host.removeEventListener("pageshow", sync);
    doc.removeEventListener("visibilitychange", sync);
    doc.removeEventListener("resume", sync);
  };
}

export function attachCalendarClock(floating: Window) {
  pin = floating;
  const sync = () => clocks.forEach(tick => tick());
  const stop = onWake(floating, sync);
  sync();
  return () => {
    stop();
    if (pin !== floating) return;
    pin = undefined;
    sync();
  };
}

// Return the absolute time of the next boundary. Recompute from the system
// clock on wake, including when the computer slept through several days.
export function watchCalendarClock(update: (now: Date) => number) {
  let host: Window = window;
  let timer: number | undefined;
  function sync() {
    if (!host.closed) host.clearTimeout(timer);
    host = pin && !pin.closed ? pin : window;
    const next = update(new Date());
    timer = host.setTimeout(sync, Math.max(50, next - Date.now() + 50));
  }
  clocks.add(sync);
  const stop = onWake(window, sync);
  sync();
  return () => {
    clocks.delete(sync);
    stop();
    if (!host.closed) host.clearTimeout(timer);
  };
}
