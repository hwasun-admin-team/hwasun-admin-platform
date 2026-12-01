import { useId } from "react";

export const libraryCatalogFilters = [
  ["all", "전체 도서"], ["unverified", "실물 미확인"], ["available", "대여 가능"], ["loaned", "대여 중"],
] as const;
export const libraryReviewFilters = [
  ["recheck", "재확인 필요"], ["location-needed", "위치 확인 필요"],
] as const;

export function LibraryBookSearchInput({ value, onChange, disabled, reference = false }: {
  value: string; onChange: (value: string) => void; disabled?: boolean; reference?: boolean;
}) {
  const help = useId();
  return <div className="lb-book-search-input">
    <label className="lb-field">
      <span>도서 찾기</span>
      <input type="search" value={value} autoComplete="off" maxLength={300} disabled={disabled}
        placeholder="예시 · 139-1, 장보고, ㅈㅂㄱ" aria-describedby={help} onChange={event => onChange(event.target.value)} />
    </label>
    <small id={help}>{reference ? "도서 번호·도서명·초성·저자·출판사·바코드" : "도서 번호·도서명·초성·저자·출판사·ISBN·바코드·보관 위치"}</small>
  </div>;
}
