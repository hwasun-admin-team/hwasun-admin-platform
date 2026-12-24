export const libraryKdcGroups = ["총류", "철학", "종교", "사회과학", "자연과학", "기술과학", "예술", "언어", "문학", "역사"] as const;
export const libraryKdcOtherPrefix = "other:";
export const libraryKdcOtherLimit = 40;
const invalidOtherCharacters = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u;

// ISBN 내용분류와 KDC 강목의 공통 주제를 짧게 표시합니다.
// https://www.nl.go.kr/seoji/contents/S20101050000.do
// https://www.mcst.go.kr/slibrary/helper/data/1240
const divisions = [
  ["총류·컴퓨터과학", "도서학·서지학", "문헌정보학", "백과사전", "강연·연설", "일반 연속간행물", "일반 학회·기관", "신문·언론", "일반 전집·총서", "향토자료"],
  ["철학", "형이상학", "인식론·인과론·인간학", "철학 체계", "경학", "동양철학·사상", "서양철학", "논리학", "심리학", "윤리학·도덕철학"],
  ["종교", "비교종교", "불교", "기독교", "도교", "천도교", null, "힌두교·브라만교", "이슬람교", "그 밖의 종교"],
  ["사회과학", "통계학", "경제학·경영학", "사회학·사회문제", "정치학", "행정학", "법학", "교육학", "풍속·예절·민속학", "국방·군사학"],
  ["자연과학", "수학", "물리학", "화학", "천문학", "지구과학", "광물학", "생명과학", "식물학", "동물학"],
  ["기술과학", "의학·보건학", "농학", "공학·토목·환경", "건축", "기계공학", "전기·전자공학", "화학공학", "제조업", "생활과학"],
  ["예술", null, "조각·조형예술", "공예", "서예", "회화·도화·판화", "사진예술", "음악", "공연예술·매체예술", "오락·스포츠"],
  ["언어", "한국어", "중국어", "일본어·기타 아시아어", "영어", "독일어", "프랑스어", "스페인어·포르투갈어", "이탈리아어", "그 밖의 언어"],
  ["문학", "한국문학", "중국문학", "일본문학·기타 아시아 문학", "영미문학", "독일문학", "프랑스문학", "스페인·포르투갈문학", "이탈리아문학", "그 밖의 문학"],
  ["역사", "아시아", "유럽", "아프리카", "북아메리카", "남아메리카", "오세아니아", null, "지리·관광", "전기·족보"],
] as const;

const exactTopics = new Map([["004", "컴퓨터과학"], ["813", "한국소설"]]);

export function isLibraryKdcGroup(value: string): boolean {
  return value.length === 7 && /^group:[0-9]$/u.test(value);
}

export function normalizeLibraryKdc(value: string): string {
  // Keep controls invalid, even when trim() would remove them at the edges.
  if (!value.startsWith(libraryKdcOtherPrefix) || invalidOtherCharacters.test(value)) return value;
  return libraryKdcOtherPrefix + value.slice(libraryKdcOtherPrefix.length).trim();
}

export function isLibraryKdcClassification(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (!value.startsWith(libraryKdcOtherPrefix)) return /^[0-9]{3}$/u.test(value) || isLibraryKdcGroup(value);
  const name = value.slice(libraryKdcOtherPrefix.length);
  return !!name && name === name.trim() && !invalidOtherCharacters.test(name) && [...name].length <= libraryKdcOtherLimit;
}

export function libraryKdcLabel(value: string | null | undefined): string | null {
  if (!isLibraryKdcClassification(value)) return null;
  if (isLibraryKdcGroup(value)) return `임시 · ${libraryKdcGroups[Number(value.at(-1))]}`;
  if (value.startsWith(libraryKdcOtherPrefix)) return `임시 · 기타 · ${value.slice(libraryKdcOtherPrefix.length)}`;
  return `${value} · ${libraryKdcTopic(value)}`;
}

export function libraryKdcTopic(value: string) {
  const major = Number(value[0]);
  const division = divisions[major][Number(value[1])];
  return exactTopics.get(value) ?? (division && value.endsWith("0") ? division : `${division ?? libraryKdcGroups[major]} 계열`);
}
