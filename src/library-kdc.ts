const kdcNumberPattern = /^[0-9]{3}$/u;

export function isLibraryKdcNumber(value: unknown): value is string {
  return typeof value === "string" && value === value.trim() && kdcNumberPattern.test(value);
}

export function isLibraryKdcClassification(value: unknown): value is string {
  return value === "기타1" || value === "기타2" || isLibraryKdcNumber(value);
}

export function libraryKdcLabel(value: string): string {
  if (value === "기타1") return "기타(주제 분명)";
  if (value === "기타2") return "기타2(주제 모호)";
  return value;
}

// KDC 6th edition divisions. Long compound names are shortened for label width.
// https://www.mcst.go.kr/slibrary/helper/data/1240
const kdcDivisions = [
  ["총류", "도서학·서지학", "문헌정보학", "백과사전", "강연·수필·연설", "일반 연속간행물", "학회·협회·기관", "신문·저널리즘", "일반 전집·총서", "향토자료"],
  ["철학", "형이상학", "인식론·인과론·인간학", "철학의 체계", "경학", "동양철학·사상", "서양철학", "논리학", "심리학", "윤리학·도덕철학"],
  ["종교", "비교종교", "불교", "기독교", "도교", "천도교", null, "힌두교·브라만교", "이슬람교", "그 밖의 종교"],
  ["사회과학", "통계자료", "경제학", "사회학·사회문제", "정치학", "행정학", "법률·법학", "교육학", "풍습·예절·민속학", "국방·군사학"],
  ["자연과학", "수학", "물리학", "화학", "천문학", "지학", "광물학", "생명과학", "식물학", "동물학"],
  ["기술과학", "의학", "농업·농학", "공학·공업·토목·환경", "건축·건축학", "기계공학", "전기·통신·전자공학", "화학공학", "제조업", "생활과학"],
  ["예술", null, "조각·조형미술", "공예", "서예", "회화·도화·디자인", "사진예술", "음악", "공연예술·매체예술", "오락·스포츠"],
  ["언어", "한국어", "중국어", "일본어·기타 아시아 언어", "영어", "독일어", "프랑스어", "스페인어·포르투갈어", "이탈리아어", "그 밖의 언어"],
  ["문학", "한국문학", "중국문학", "일본문학·기타 아시아 문학", "영미문학", "독일문학", "프랑스문학", "스페인·포르투갈문학", "이탈리아문학", "그 밖의 문학"],
  ["역사", "아시아", "유럽", "아프리카", "북아메리카", "남아메리카", "오세아니아·양극지방", null, "지리", "전기"],
];
const kdcPrintHeadings = new Map([
  ["004", "컴퓨터과학"],
  ["813", "한국소설"],
]);

export function libraryKdcMainClass(value?: string | null): string | null {
  return isLibraryKdcNumber(value) ? kdcDivisions[Number(value[0])][0] : null;
}

export function libraryKdcPrintTopic(value: string): string {
  if (!isLibraryKdcNumber(value)) return libraryKdcLabel(value);
  const heading = kdcPrintHeadings.get(value);
  if (heading) return heading;

  const divisions = kdcDivisions[Number(value[0])];
  const division = divisions[Number(value[1])];
  if (!division) return `KDC 대분류 · ${divisions[0]}`;
  return value[2] === "0" ? division : `KDC 강목 · ${division}`;
}
