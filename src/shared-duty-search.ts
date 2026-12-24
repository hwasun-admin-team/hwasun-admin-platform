const leadingJamo = 0x1100;
const syllableStart = 0xac00;
const syllableEnd = 0xd7a3;
const syllablesPerInitial = 588;
const initials = /^[\u1100-\u1112]$/u;

function normalize(value: string) {
  return value.normalize("NFKC").toLocaleLowerCase("ko-KR").trim();
}

function compact(value: string) {
  return value.replace(/[\p{White_Space}\p{Punctuation}]+/gu, "");
}

function matchesInitials(text: string, word: string) {
  for (let start = 0; start <= text.length - word.length; start++) {
    let index = 0;
    for (; index < word.length; index++) {
      const character = text.charCodeAt(start + index);
      const query = word.charCodeAt(index);
      if (character === query) continue;
      if (!initials.test(word[index]) || character < syllableStart || character > syllableEnd ||
        leadingJamo + Math.floor((character - syllableStart) / syllablesPerInitial) !== query) break;
    }
    if (index === word.length) return true;
  }
  return false;
}

// Scope this index to one authorized set of calendar rows. Build lazily on
// first search, reuse the Korean normalization while the user keeps typing.
export function createDutySearchIndex() {
  const fields = new Map<string, { value: string; compact: string }>();
  return (input: string) => {
    let parsed = fields.get(input);
    if (!parsed) {
      const value = normalize(input);
      parsed = { value, compact: compact(value) };
      fields.set(input, parsed);
    }
    return parsed;
  };
}

export function createDutySearch(query: string, index?: ReturnType<typeof createDutySearchIndex>) {
  const normalized = normalize(query);
  if (!normalized) return undefined;
  const terms = normalized.split(/\s+/u).map(text => {
    const segment = compact(text);
    return { text, segment, hasInitial: /[\u1100-\u1112]/u.test(segment) };
  });

  return (...fields: (string | null | undefined)[]) => {
    const data = fields.filter((field): field is string => !!field);
    const parsed = index && data.map(index);
    const values = parsed ? parsed.map(x => x.value) : data.map(normalize);
    const segments = parsed ? parsed.map(x => x.compact) : values.map(compact);
    return terms.every(({ text, segment, hasInitial }) =>
      values.some(value => value.includes(text)) ||
      !!segment && segments.some(value => hasInitial ? matchesInitials(value, segment) : value.includes(segment)),
    );
  };
}
