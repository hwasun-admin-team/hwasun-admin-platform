import { expect, it } from "vitest";
import { credentialSummary, instructorGender, residenceAddress } from "../src/instructor-evidence";

it("shows recognizable legacy gender values and leaves unknown values for confirmation", () => {
  expect(["male", "Female", "미정", ""].map(instructorGender)).toEqual(["남", "여", "", ""]);
});

it("extracts a labelled address only when there is a single candidate", () => {
  const address = "전남 예시군 예시읍 예시로 100";
  expect(residenceAddress(`주민등록초본\n현재 주소: ${address}\n변동 사유: 전입`)).toBe(address);
  expect(residenceAddress(`${address}\n이전 주소: ${address}`)).toBe("");
  expect(residenceAddress(`주소: ${address}\n주소: 전남 예시군 예시읍 다음길 101`)).toBe("");
});

it("summarizes labelled qualification and career facts without copying unrelated fields", () => {
  const text = "자격명: 예시지도사\n발급기관: 예시기관\n근무기간: 2025.01~2025.12\n담당업무: 기초교육\n주민등록번호: 생략\n계좌번호: 생략";
  expect(credentialSummary(text)).toBe("자격명: 예시지도사\n발급기관: 예시기관\n경력기간: 2025.01~2025.12\n담당업무: 기초교육");
});
