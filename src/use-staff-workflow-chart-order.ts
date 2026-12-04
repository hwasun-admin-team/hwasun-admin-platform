import { useLayoutEffect, useState } from "react";
import { readChartOrder, type ChartOrder } from "./staff-workflow-chart-order";

function read(key: string) {
  try { return readChartOrder(window.localStorage.getItem(key)); }
  catch { return undefined; }
}

export function useChartOrder(accountKey: string) {
  const key = "staff-workflow:chart-order:v1:" + accountKey;
  const load = () => ({ key, order: read(key) ?? {}, localOnly: false });
  const [saved, setSaved] = useState(load);
  const order: ChartOrder = saved.key === key ? saved.order : {};
  useLayoutEffect(() => {
    const sync = () => setSaved({ key, order: read(key) ?? {}, localOnly: false });
    sync();
    function onStorage(event: StorageEvent) {
      if (event.key === key || event.key === null) sync();
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [key]);

  function update(change: (current: ChartOrder) => ChartOrder) {
    const current = saved.key === key && saved.localOnly ? order : read(key) ?? order;
    const next = change(current);
    let persisted = true;
    try {
      if (Object.keys(next).length) window.localStorage.setItem(key, JSON.stringify(next));
      else window.localStorage.removeItem(key);
    } catch { persisted = false; }
    setSaved({ key, order: next, localOnly: !persisted });
    return persisted;
  }
  return { chartOrder: order, updateChartOrder: update };
}
