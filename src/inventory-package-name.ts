// Only a product title or a specification is a source of package size. The
// receipt's quantity, price and unit columns describe the transaction.
const count = String.raw`\d+(?:[.,]\d+)?`;
const units = "개입|매입|장입|입|개|매|장|권|롤|봉|병|팩|통|박스|세트|묶음|포|캡슐|정|티백|스틱|킬로그램|밀리리터|리터|그램|kg|mg|ml|g|l";
const measureWith = (labels: string) => String.raw`${count}\s*(?:${labels})(?:\s*(?:묶음|포장))?`;
const measure = measureWith(units);
const multiplier = String.raw`[x×*]\s*${count}(?:\s*(?:${units}))?`;
const bundle = (item: string) => String.raw`(?:${item})(?:\s*${item})*(?:\s*(?:\(\s*(?:${multiplier}|\d+)\s*\)|${multiplier}))*`;
const packageEnd = new RegExp(bundle(measure) + "$", "iu");
const printedSpec = new RegExp(String.raw`(?:규격\s*[:：]?\s*)?(${bundle(measureWith(units + "|mm|cm|m"))})$`, "iu");
const finalMultiplier = new RegExp(String.raw`(?:^|\s)(\(?\s*${multiplier}\s*\)?)$`, "iu");
const packageParts = new RegExp(String.raw`\(\s*(?:${multiplier}|\d+)\s*\)|${multiplier}|${measure}`, "giu");

function inModelNumber(text: string, start: number, part: string): boolean {
  return /(?:^|[^A-Za-z0-9])[A-Z]{1,3}$/u.test(text.slice(0, start)) && /^\d+[a-z]+$/iu.test(part);
}

// The gram value following a paper size describes the sheet, not the package weight.
const paperSizeAtEnd = /(?:^|\s)([AB](?:10|[0-9]))\s*$/iu;
const startsWithGrammage = /^\d+(?:[.,]\d+)?\s*(?:g|그램)(?![a-z])/iu;

export function splitInventoryPrintedTitle(title: string) {
  const match = printedSpec.exec(title);
  const prefix = match ? title.slice(0, match.index).trim() : "";
  // A capitalized 3M is also a brand. A name-only receipt cannot distinguish
  // that from three metres, so preserve the printed title.
  if (match?.[1] === "3M") return { name: title, spec: "" };
  if (match && startsWithGrammage.test(match[1])) {
    const paper = paperSizeAtEnd.exec(prefix);
    if (paper && prefix.slice(0, paper.index).trim()) return { name: prefix.slice(0, paper.index).trim(), spec: paper[1] + " " + match[1] };
  }
  if (match && /\p{L}/u.test(prefix) && !inModelNumber(title, match.index, match[1])) return { name: prefix, spec: match[1] };
  return { name: title, spec: "" };
}

export function inventoryPackageSuffix(value: string): string {
  const text = value.trim();
  const suffix = packageEnd.exec(text);
  if (suffix && !inModelNumber(text, suffix.index, suffix[0])) return suffix[0];
  const times = finalMultiplier.exec(text);
  if (times) return times[1];
  const wrapped = /[([]([^()[\]]+)[)\]]$/u.exec(text);
  return wrapped ? packageEnd.exec(wrapped[1])?.[0] ?? "" : "";
}

const countLabel = (text: string) => text.replace(/(\d[\d,.]*)\s*개(?:\s*입)?(?!\s*(?:묶음|포장|세트))(?=$|[\s()[\],·/×*]|[xX]\s*\d)/gu, "$1개입");
const comparison = (text: string) => countLabel(text.normalize("NFKC")).toLowerCase()
  .replace(/[\s()[\]]/gu, "").replace(/[×*]/gu, "x").replace(/(\d)개입/gu, "$1입")
  .replace(/(\d)(장|매)입/gu, "$1$2").replace(/(\d),(?=\d{3}(?!\d))/gu, "$1");

const measurementUnits: Record<string, [string, number]> = {
  l: ["volume", 1000], 리터: ["volume", 1000], ml: ["volume", 1], 밀리리터: ["volume", 1],
  kg: ["weight", 1000000], 킬로그램: ["weight", 1000000],
  g: ["weight", 1000], 그램: ["weight", 1000], mg: ["weight", 1],
};

function packageTokens(text: string) {
  return [...text.matchAll(packageParts)].flatMap(match => {
    const start = match.index!, end = start + match[0].length;
    const raw = match[0], next = text.slice(end);
    // "3개월", model numbers and unrelated words are not source package counts.
    if (/^\p{L}/u.test(next) && !/^[xX]\s*\d/u.test(next)) return [];
    if (inModelNumber(text, start, raw)) return [];
    // X7-30 (or X7/B) identifies a model, not a pack of seven.
    if (/^[xX]/u.test(raw) && /^[-/_.][A-Za-z0-9]/u.test(next)) return [];
    if (startsWithGrammage.test(raw) && paperSizeAtEnd.test(text.slice(0, start))) return [];
    if (/^[xX]/u.test(raw) && /[A-Za-z]/u.test(text[start - 1] ?? "") &&
        !/\d\s*(?:mg|kg|ml|g|l)$/iu.test(text.slice(0, start))) return [];
    const value = comparison(raw);
    const parsed = /^(x?)(\d+(?:\.\d+)?)(.*)$/u.exec(value);
    if (!parsed) return [];
    const [, times, amount, unit] = parsed;
    const unitKey = unit.replace(/(?:포장|묶음)$/u, "") || unit;
    const [measure, scale] = measurementUnits[unitKey] ?? [unitKey === "장" ? "매" : unitKey, 1];
    // A parenthesized number lacking a multiplication sign is ambiguous OCR.
    const dimension = times ? "multiplier:" + measure : measure || "printed-number";
    return [{ dimension, size: Number((Number(amount) * scale).toPrecision(12)), start, end }];
  });
}

function specificationPackage(spec: string): string {
  const sizes = packageTokens(spec);
  if (!sizes.some(size => size.dimension !== "printed-number")) return "";
  const first = sizes[0], last = sizes[sizes.length - 1];
  const segment = spec.slice(first.start, last.end);
  if (inventoryPackageSuffix(segment) === segment) return segment;
  // A separate column can contain options on either side of a pack size.
  // Keep those options in their source column while carrying the size across.
  return sizes.map(size => spec.slice(size.start, size.end)).join(" ");
}

export function inventoryPackageConflict(name: string, spec: string): boolean {
  const own = packageTokens(name), printed = packageTokens(spec);
  return printed.some(token => {
    const comparable = own.filter(part => part.dimension === token.dimension);
    return comparable.length > 0 && !comparable.some(part => part.size === token.size);
  });
}

/** Package measures may move between the product title and specification.
 * Keep specification options (paper size, colour, model) in the comparison too. */
export function inventoryPackSpecKey(name: string, spec: string): string {
  const printedSpec = spec.normalize("NFKC");
  const specTokens = packageTokens(printedSpec);
  const measures = [...packageTokens(name.normalize("NFKC")), ...specTokens]
    .map(token => token.dimension + "=" + token.size);
  let options = printedSpec;
  for (const { start, end } of specTokens.slice().reverse()) {
    options = options.slice(0, start) + options.slice(end);
  }
  return JSON.stringify([comparison(options), [...new Set(measures)].sort()]);
}

/** Keep a printed purchase size in the inventory name while preserving the
 * original specification for review. Applying this to a reviewed import is idempotent. */
export function inventoryPackageName(name: string, spec = ""): string {
  if (!name.trim()) return name;
  const own = inventoryPackageSuffix(name);
  const fromSpec = specificationPackage(spec);
  let title = countLabel(name);
  if (own && name.endsWith(own)) {
    const prefix = name.slice(0, -own.length).trimEnd();
    if (prefix && !/[([/]$/u.test(prefix)) title = countLabel(prefix) + " " + countLabel(own);
  }
  if (!fromSpec || inventoryPackageConflict(name, spec)) return title;
  const printed = packageTokens(fromSpec), existing = packageTokens(title);
  // A specification can repeat part of the title, in different units, and add
  // another measure or a multiplier. Only bring the missing terms across.
  const missing = printed.filter(next => !existing.some(part =>
    part.dimension === next.dimension && part.size === next.size));
  if (!missing.length) return title;
  if (missing.length === printed.length) return title.trimEnd() + " " + countLabel(fromSpec);
  for (const token of missing) {
    const text = countLabel(fromSpec.slice(token.start, token.end));
    title = title.trimEnd() + (text.startsWith("(") ? "" : " ") + text;
  }
  return title;
}
