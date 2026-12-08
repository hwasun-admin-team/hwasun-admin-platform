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

export function createDutySearch(query: string) {
  const normalized = normalize(query);
  if (!normalized) return undefined;
  const terms = normalized.split(/\s+/u).map(text => {
    const segment = compact(text);
    return { text, segment, hasInitial: /[\u1100-\u1112]/u.test(segment) };
  });

  return (...fields: (string | null | undefined)[]) => {
    const values = fields.filter((field): field is string => !!field).map(normalize);
    const segments = values.map(compact);
    return terms.every(({ text, segment, hasInitial }) =>
      values.some(value => value.includes(text)) ||
      !!segment && segments.some(value => hasInitial ? matchesInitials(value, segment) : value.includes(segment)),
    );
  };
}
