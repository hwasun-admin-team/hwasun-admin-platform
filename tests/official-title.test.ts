import { describe, expect, it } from "vitest";
import { officialTitleFromHeader, extractOfficialTitle } from "../src/official-title";

const word=(text:string, x=45, y=90, width=140, height=14)=>({text,x,y,width,height});
const title=(...tokens:ReturnType<typeof word>[])=>officialTitleFromHeader({tokens,width:600,height:400});

describe("받은 공문 첫 페이지 제목",()=>{
  it.each(["제 목   ","제목: ","[제목]","공문 제목：","제 목 _ "])("제목 표기 %s",prefix=>{
    expect(title(word(prefix+"2027년 신청 안내"))).toBe("2027년 신청 안내");
  });
  it("글자 좌표로 갈라진 문자를 합치고 본문과 머리말은 제외한다",()=>{
    expect(title(word("지원 기관",260,20),word("수신자",50,52),word("목",79,94,10),word("제",52,90,10),
      word("안",222,90,12),word("내",235,90,12),word("행사 일정",120,90,90),word("1. 행사 계획",50,128)))
      .toBe("행사 일정 안내");
  });
  it("들여쓴 긴 제목의 연속 줄을 포함하고 번호가 붙은 본문은 제외한다",()=>{
    const first=word("제목 운영 계획 및 제출 서식",45,140,465);
    expect(title(first,word("변경 안내",118,162))).toBe("운영 계획 및 제출 서식 변경 안내");
    expect(title(first,word("1. 보내실 곳",118,162))).toBe("운영 계획 및 제출 서식");
  });
  it("본문·첨부·관계없는 표·문서 밖의 글자를 채워 넣지 않는다",()=>{
    expect(title(word("1. 제출 방법",48,82),word("제목: 예시",48,112))).toBe("");
    expect(title(word("붙임 자료",48,77),word("제목 예시",48,112))).toBe("");
    expect(title(word("제목 예시",320,100))).toBe("");
    expect(title(word("제목 예시",54,430))).toBe("");
    expect(title(word("제목입니다"))).toBe("");
    expect(title(word("제목"),word("1. 홍보 자료",125,109))).toBe("");
  });
  it("검은색으로 가려진 필드, 낮은 신뢰도, 오류 문자와 지나치게 긴 제목은 제안하지 않는다",()=>{
    const layout={width:600,height:400,tokens:[word("제목 시험 활동 안내")]};
    expect(officialTitleFromHeader(layout,()=>false)).toBe("");
    expect(officialTitleFromHeader({...layout,tokens:[{...layout.tokens[0],confidence:30}]})).toBe("");
    expect(title(word("제목 공문\ufffd사본"))).toBe("");
    expect(title(word("제목 "+"문".repeat(121)))).toBe("");
  });
  it("잘못된 형식·한도 초과·취소 시 PDF 작업을 시작하지 않는다",async()=>{
    const file=new File(["invalid"],"sample.pdf");
    expect(await extractOfficialTitle(file)).toBe("");
    expect(await extractOfficialTitle(new File(["%PDF-"],"sample.txt"))).toBe("");
    expect(await extractOfficialTitle({name:"sample.pdf",size:20*1024*1024+1} as File)).toBe("");
    await expect(extractOfficialTitle(file,AbortSignal.abort())).rejects.toMatchObject({name:"AbortError"});
  });
});
