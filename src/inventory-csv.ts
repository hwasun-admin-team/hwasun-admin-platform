type InventoryCsvValue = string | number | null;
type InventoryCsvRows = readonly (readonly InventoryCsvValue[])[];

function csvField(value: InventoryCsvValue) {
  let text = String(value ?? "");
  if (typeof value === "string" && (/^[\s\u0000-\u001f]*[=+@\-＝＋＠－]/u.test(text) || /^[\t\r\n]/.test(text))) {
    text = "'" + text;
  }
  return '"' + text.replace(/"/g, '""') + '"';
}

export function inventoryCsv(rows: InventoryCsvRows): string {
  return "\uFEFF" + rows.map(row => row.map(csvField).join(",")).join("\r\n");
}

export function downloadInventoryCsv(filename: string, rows: InventoryCsvRows) {
  const blob = new Blob([inventoryCsv(rows)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
