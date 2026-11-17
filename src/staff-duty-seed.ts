import { validateDutyPlan, type DutyPlan } from "./staff-duty-model";

/** Role-only planning labels recovered from the user-provided HWP.
 * Original employee names and the HWP binary are deliberately absent.
 * v1 input is migrated by the current validator without inventing schedules,
 * primary/secondary classifications, completion events or instructions.
 */
const seed = {
  "version": 1,
  "year": 2027,
  "roles": [
    {
      "id": "director",
      "title": "교육원장",
      "subtitle": "교육원 총괄"
    },
    {
      "id": "administration-lead",
      "title": "부원장",
      "subtitle": "행정 및 예산 관련 업무"
    },
    {
      "id": "education-lead",
      "title": "교육팀장",
      "subtitle": "강사 및 교육생 관련 기획 업무"
    },
    {
      "id": "lifelong-educator",
      "title": "평생교육사",
      "subtitle": "강사 및 교육생 관련 운영 업무"
    },
    {
      "id": "new-staff",
      "title": "신규 담당(미정)",
      "subtitle": "2027년 증원 계획 · 배정 전"
    }
  ],
  "domains": [
    {
      "id": "approval",
      "title": "전자결재",
      "menuKey": "approval"
    },
    {
      "id": "education",
      "title": "교육운영",
      "menuKey": "education"
    },
    {
      "id": "learners",
      "title": "교육생 관리",
      "menuKey": "learners"
    },
    {
      "id": "instructors",
      "title": "강사 관리",
      "menuKey": "instructors"
    },
    {
      "id": "hr",
      "title": "직원 인사",
      "menuKey": "hr"
    },
    {
      "id": "finance",
      "title": "예산·회계",
      "menuKey": "finance"
    },
    {
      "id": "operations",
      "title": "기관운영",
      "menuKey": "operations"
    },
    {
      "id": "documents",
      "title": "문서·자료",
      "menuKey": "documents"
    },
    {
      "id": "evaluation",
      "title": "평가·성과",
      "menuKey": "evaluation"
    }
  ],
  "tasks": [
    {
      "id": "hwp-1-1",
      "title": "교육원 운영 총괄 및 정책 결정",
      "domainId": null,
      "roleId": null,
      "origin": {
        "kind": "hwp",
        "title": "교육원 운영 총괄 및 정책 결정",
        "role": "교육원장",
        "detail": "원문 1번 업무 · 원문 세부 업무: 교육원 운영 총괄 및 정책 결정"
      }
    },
    {
      "id": "hwp-1-2",
      "title": "예산 계획 및 운영 관리",
      "domainId": "finance",
      "roleId": "director",
      "origin": {
        "kind": "hwp",
        "title": "예산 계획 및 운영 관리",
        "role": "교육원장",
        "detail": "원문 2번 업무 · 원문 세부 업무: 예산 계획 및 운영 관리"
      }
    },
    {
      "id": "hwp-1-3",
      "title": "대외 협력 및 지원사업 공모",
      "domainId": null,
      "roleId": null,
      "origin": {
        "kind": "hwp",
        "title": "대외 협력 및 지원사업 공모",
        "role": "교육원장",
        "detail": "원문 3번 업무 · 원문 세부 업무: 대외 협력 및 지원사업 공모"
      }
    },
    {
      "id": "hwp-1-4",
      "title": "교육 프로그램 평가 및 개선 방향 설정",
      "domainId": "evaluation",
      "roleId": "director",
      "origin": {
        "kind": "hwp",
        "title": "교육 프로그램 평가 및 개선 방향 설정",
        "role": "교육원장",
        "detail": "원문 4번 업무 · 원문 세부 업무: 교육 프로그램 평가 및 개선 방향 설정"
      }
    },
    {
      "id": "hwp-1-5",
      "title": "직원 및 강사 관리, 인사 관련 업무",
      "domainId": "hr",
      "roleId": "director",
      "origin": {
        "kind": "hwp",
        "title": "직원 및 강사 관리, 인사 관련 업무",
        "role": "교육원장",
        "detail": "원문 5번 업무 · 원문 세부 업무: 직원 및 강사 관리, 인사 관련 업무"
      }
    },
    {
      "id": "hwp-1-6",
      "title": "담임업무(반 교육생 관리, 개별 상담 등)",
      "domainId": "learners",
      "roleId": "director",
      "origin": {
        "kind": "hwp",
        "title": "담임업무(반 교육생 관리, 개별 상담 등)",
        "role": "교육원장",
        "detail": "원문 6번 업무 · 원문 세부 업무: 담임업무(반 교육생 관리, 개별 상담 등)"
      }
    },
    {
      "id": "hwp-2-1",
      "title": "교육원 행정 및 운영 지원",
      "domainId": "operations",
      "roleId": "administration-lead",
      "origin": {
        "kind": "hwp",
        "title": "교육원 행정 및 운영 지원",
        "role": "행정팀장",
        "detail": "원문 1번 업무 · 원문 세부 업무: 교육원 행정 및 운영 지원"
      }
    },
    {
      "id": "hwp-2-2",
      "title": "예산 집행 및 회계 관리",
      "domainId": "finance",
      "roleId": "administration-lead",
      "origin": {
        "kind": "hwp",
        "title": "예산 집행 및 회계 관리",
        "role": "행정팀장",
        "detail": "원문 2번 업무 · 원문 세부 업무: 예산 집행 및 회계 관리"
      }
    },
    {
      "id": "hwp-2-3",
      "title": "시설 유지보수(비품 관리) 및 안전 관리",
      "domainId": "operations",
      "roleId": "administration-lead",
      "origin": {
        "kind": "hwp",
        "title": "시설 유지보수(비품 관리) 및 안전 관리",
        "role": "행정팀장",
        "detail": "원문 3번 업무 · 원문 세부 업무: 시설 유지보수(비품 관리) 및 안전 관리"
      }
    },
    {
      "id": "hwp-2-4",
      "title": "교육원 홍보 및 학습자 모집 업무",
      "domainId": null,
      "roleId": null,
      "origin": {
        "kind": "hwp",
        "title": "교육원 홍보 및 학습자 모집 업무",
        "role": "행정팀장",
        "detail": "원문 4번 업무 · 원문 세부 업무: 교육원 홍보 및 학습자 모집 업무"
      }
    },
    {
      "id": "hwp-2-5",
      "title": "교육 관련 서류 및 행정 절차 관리",
      "domainId": "documents",
      "roleId": "administration-lead",
      "origin": {
        "kind": "hwp",
        "title": "교육 관련 서류 및 행정 절차 관리",
        "role": "행정팀장",
        "detail": "원문 5번 업무 · 원문 세부 업무: 교육 관련 서류 및 행정 절차 관리"
      }
    },
    {
      "id": "hwp-3-1-1",
      "title": "학기별 수업 편성",
      "domainId": "education",
      "roleId": "education-lead",
      "origin": {
        "kind": "hwp",
        "title": "교육 프로그램 기획 및 운영",
        "role": "교육팀장",
        "detail": "원문 1번 업무 · 하위 항목 1 · 원문 세부 업무: 학기별 수업 편성"
      }
    },
    {
      "id": "hwp-3-1-2",
      "title": "월별행사 기획 및 운영",
      "domainId": "education",
      "roleId": "education-lead",
      "origin": {
        "kind": "hwp",
        "title": "교육 프로그램 기획 및 운영",
        "role": "교육팀장",
        "detail": "원문 1번 업무 · 하위 항목 2 · 원문 세부 업무: 월별행사 기획 및 운영"
      }
    },
    {
      "id": "hwp-3-1-3",
      "title": "인스타 홍보 관리",
      "domainId": null,
      "roleId": null,
      "origin": {
        "kind": "hwp",
        "title": "교육 프로그램 기획 및 운영",
        "role": "교육팀장",
        "detail": "원문 1번 업무 · 하위 항목 3 · 원문 세부 업무: 인스타 홍보 관리"
      }
    },
    {
      "id": "hwp-3-2-1",
      "title": "강사 채용 및 강사 교육",
      "domainId": "instructors",
      "roleId": "education-lead",
      "origin": {
        "kind": "hwp",
        "title": "강사진 섭외 및 교육 일정 조정",
        "role": "교육팀장",
        "detail": "원문 2번 업무 · 하위 항목 1 · 원문 세부 업무: 강사 채용 및 강사 교육"
      }
    },
    {
      "id": "hwp-3-2-2",
      "title": "강사 교육 일정 조정",
      "domainId": "instructors",
      "roleId": "education-lead",
      "origin": {
        "kind": "hwp",
        "title": "강사진 섭외 및 교육 일정 조정",
        "role": "교육팀장",
        "detail": "원문 2번 업무 · 하위 항목 2 · 원문 세부 업무: 강사 교육 일정 조정"
      }
    },
    {
      "id": "hwp-3-2-3",
      "title": "전체 강좌 관리(수업운영계획서, 교육일지 등)",
      "domainId": "education",
      "roleId": "education-lead",
      "origin": {
        "kind": "hwp",
        "title": "강사진 섭외 및 교육 일정 조정",
        "role": "교육팀장",
        "detail": "원문 2번 업무 · 하위 항목 3 · 원문 세부 업무: 전체 강좌 관리(수업운영계획서, 교육일지 등)"
      }
    },
    {
      "id": "hwp-3-3-1",
      "title": "학습자별 수업 편성",
      "domainId": "education",
      "roleId": "education-lead",
      "origin": {
        "kind": "hwp",
        "title": "학습자 맞춤형 교육 설계 및 피드백 수집",
        "role": "교육팀장",
        "detail": "원문 3번 업무 · 하위 항목 1 · 원문 세부 업무: 학습자별 수업 편성"
      }
    },
    {
      "id": "hwp-3-3-2",
      "title": "학습자 수업 피드백 점검",
      "domainId": "evaluation",
      "roleId": "education-lead",
      "origin": {
        "kind": "hwp",
        "title": "학습자 맞춤형 교육 설계 및 피드백 수집",
        "role": "교육팀장",
        "detail": "원문 3번 업무 · 하위 항목 2 · 원문 세부 업무: 학습자 수업 피드백 점검"
      }
    },
    {
      "id": "hwp-3-3-3",
      "title": "전자 출결 통계 및 전체 총괄",
      "domainId": "education",
      "roleId": "education-lead",
      "origin": {
        "kind": "hwp",
        "title": "학습자 맞춤형 교육 설계 및 피드백 수집",
        "role": "교육팀장",
        "detail": "원문 3번 업무 · 하위 항목 3 · 원문 세부 업무: 전자 출결 통계 및 전체 총괄"
      }
    },
    {
      "id": "hwp-3-4-1",
      "title": "지체장애/청각장애/시각장애/정신장애 교육 기획",
      "domainId": "education",
      "roleId": "education-lead",
      "origin": {
        "kind": "hwp",
        "title": "장애 유형별 교육 지원 방안 마련",
        "role": "교육팀장",
        "detail": "원문 4번 업무 · 하위 항목 1 · 원문 세부 업무: 지체장애/청각장애/시각장애/정신장애 교육 기획"
      }
    },
    {
      "id": "hwp-3-4-2",
      "title": "송영 서비스 기획 및 추진",
      "domainId": null,
      "roleId": null,
      "origin": {
        "kind": "hwp",
        "title": "장애 유형별 교육 지원 방안 마련",
        "role": "교육팀장",
        "detail": "원문 4번 업무 · 하위 항목 2 · 원문 세부 업무: 송영 서비스 기획 및 추진"
      }
    },
    {
      "id": "hwp-3-5-1",
      "title": "수업 만족도 조사 통계 및 보고서 작성",
      "domainId": "evaluation",
      "roleId": "education-lead",
      "origin": {
        "kind": "hwp",
        "title": "교육 효과 분석 및 보고서 작성",
        "role": "교육팀장",
        "detail": "원문 5번 업무 · 하위 항목 1 · 원문 세부 업무: 수업 만족도 조사 통계 및 보고서 작성"
      }
    },
    {
      "id": "hwp-3-6-1",
      "title": "순회문고, 기관 협약 등",
      "domainId": null,
      "roleId": null,
      "origin": {
        "kind": "hwp",
        "title": "외부 기관 연계 및 협약 추진",
        "role": "교육팀장",
        "detail": "원문 6번 업무 · 하위 항목 1 · 원문 세부 업무: 순회문고, 기관 협약 등"
      }
    },
    {
      "id": "hwp-3-7",
      "title": "담임업무(반 교육생 관리, 개별 상담 등)",
      "domainId": "learners",
      "roleId": "education-lead",
      "origin": {
        "kind": "hwp",
        "title": "담임업무(반 교육생 관리, 개별 상담 등)",
        "role": "교육팀장",
        "detail": "원문 7번 업무 · 원문 세부 업무: 담임업무(반 교육생 관리, 개별 상담 등)"
      }
    },
    {
      "id": "hwp-4-1-1",
      "title": "학습자 상담 및 불편사항 개선",
      "domainId": "learners",
      "roleId": "lifelong-educator",
      "origin": {
        "kind": "hwp",
        "title": "학습자 상담 및 개별 맞춤 지원",
        "role": "평생교육사",
        "detail": "원문 1번 업무 · 하위 항목 1 · 원문 세부 업무: 학습자 상담 및 불편사항 개선"
      }
    },
    {
      "id": "hwp-4-2-1",
      "title": "교육생 전자 출결 확인(출결 버스)",
      "domainId": "education",
      "roleId": "lifelong-educator",
      "origin": {
        "kind": "hwp",
        "title": "수업 운영 지원 및 학습자 참여 관리",
        "role": "평생교육사",
        "detail": "원문 2번 업무 · 하위 항목 1 · 원문 세부 업무: 교육생 전자 출결 확인(출결 버스)"
      }
    },
    {
      "id": "hwp-4-2-2",
      "title": "교육생 스케줄 및 참여도 관리",
      "domainId": "learners",
      "roleId": "lifelong-educator",
      "origin": {
        "kind": "hwp",
        "title": "수업 운영 지원 및 학습자 참여 관리",
        "role": "평생교육사",
        "detail": "원문 2번 업무 · 하위 항목 2 · 원문 세부 업무: 교육생 스케줄 및 참여도 관리"
      }
    },
    {
      "id": "hwp-4-2-3",
      "title": "교육생 급간식 대장 관리(급간식 사진, 취식 사진)",
      "domainId": "operations",
      "roleId": "lifelong-educator",
      "origin": {
        "kind": "hwp",
        "title": "수업 운영 지원 및 학습자 참여 관리",
        "role": "평생교육사",
        "detail": "원문 2번 업무 · 하위 항목 3 · 원문 세부 업무: 교육생 급간식 대장 관리(급간식 사진, 취식 사진)"
      }
    },
    {
      "id": "hwp-4-3-1",
      "title": "강의실 교구·교재관리(소모성 교재 포함)",
      "domainId": "operations",
      "roleId": "lifelong-educator",
      "origin": {
        "kind": "hwp",
        "title": "프로그램 개발 및 교육자료 관리",
        "role": "평생교육사",
        "detail": "원문 3번 업무 · 하위 항목 1 · 원문 세부 업무: 강의실 교구·교재관리(소모성 교재 포함)"
      }
    },
    {
      "id": "hwp-4-3-2",
      "title": "정규수업 외 별도 활동 개발(일일임무 등)",
      "domainId": "education",
      "roleId": "lifelong-educator",
      "origin": {
        "kind": "hwp",
        "title": "프로그램 개발 및 교육자료 관리",
        "role": "평생교육사",
        "detail": "원문 3번 업무 · 하위 항목 2 · 원문 세부 업무: 정규수업 외 별도 활동 개발(일일임무 등)"
      }
    },
    {
      "id": "hwp-4-3-3",
      "title": "블로그 홍보 관리",
      "domainId": null,
      "roleId": null,
      "origin": {
        "kind": "hwp",
        "title": "프로그램 개발 및 교육자료 관리",
        "role": "평생교육사",
        "detail": "원문 3번 업무 · 하위 항목 3 · 원문 세부 업무: 블로그 홍보 관리"
      }
    },
    {
      "id": "hwp-4-4-1",
      "title": "취업 및 직업 교육 연계 프로그램 운영",
      "domainId": null,
      "roleId": null,
      "origin": {
        "kind": "hwp",
        "title": "사회 참여 활동 및 연계 프로그램 운영",
        "role": "평생교육사",
        "detail": "원문 4번 업무 · 하위 항목 1 · 원문 세부 업무: 취업 및 직업 교육 연계 프로그램 운영"
      }
    },
    {
      "id": "hwp-4-4-2",
      "title": "사회 참여 활동 연계 지원",
      "domainId": null,
      "roleId": null,
      "origin": {
        "kind": "hwp",
        "title": "사회 참여 활동 및 연계 프로그램 운영",
        "role": "평생교육사",
        "detail": "원문 4번 업무 · 하위 항목 2 · 원문 세부 업무: 사회 참여 활동 연계 지원"
      }
    },
    {
      "id": "hwp-4-5-1",
      "title": "수업 모니터링 및 피드백(수업별 사진촬영 등)",
      "domainId": "evaluation",
      "roleId": "lifelong-educator",
      "origin": {
        "kind": "hwp",
        "title": "교육 효과 평가 및 개선 사항 도출",
        "role": "평생교육사",
        "detail": "원문 5번 업무 · 하위 항목 1 · 원문 세부 업무: 수업 모니터링 및 피드백(수업별 사진촬영 등)"
      }
    },
    {
      "id": "hwp-4-6",
      "title": "담임업무(반 교육생 관리, 개별 상담 등)",
      "domainId": "learners",
      "roleId": "lifelong-educator",
      "origin": {
        "kind": "hwp",
        "title": "담임업무(반 교육생 관리, 개별 상담 등)",
        "role": "평생교육사",
        "detail": "원문 6번 업무 · 원문 세부 업무: 담임업무(반 교육생 관리, 개별 상담 등)"
      }
    },
    {
      "id": "site-apr-01",
      "title": "기안 관리",
      "domainId": "approval",
      "roleId": null,
      "origin": {
        "kind": "site",
        "title": "기안",
        "role": "배정 전",
        "detail": "사이트 사이드바 기준 추가 업무 · 원문에 없는 보완 항목"
      }
    },
    {
      "id": "site-apr-02",
      "title": "결재 관리",
      "domainId": "approval",
      "roleId": null,
      "origin": {
        "kind": "site",
        "title": "결재",
        "role": "배정 전",
        "detail": "사이트 사이드바 기준 추가 업무 · 원문에 없는 보완 항목"
      }
    },
    {
      "id": "site-apr-03",
      "title": "진행 관리",
      "domainId": "approval",
      "roleId": null,
      "origin": {
        "kind": "site",
        "title": "진행",
        "role": "배정 전",
        "detail": "사이트 사이드바 기준 추가 업무 · 원문에 없는 보완 항목"
      }
    },
    {
      "id": "site-apr-05",
      "title": "반려 관리",
      "domainId": "approval",
      "roleId": null,
      "origin": {
        "kind": "site",
        "title": "반려",
        "role": "배정 전",
        "detail": "사이트 사이드바 기준 추가 업무 · 원문에 없는 보완 항목"
      }
    },
    {
      "id": "site-apr-04",
      "title": "완료 관리",
      "domainId": "approval",
      "roleId": null,
      "origin": {
        "kind": "site",
        "title": "완료",
        "role": "배정 전",
        "detail": "사이트 사이드바 기준 추가 업무 · 원문에 없는 보완 항목"
      }
    },
    {
      "id": "site-edu-08",
      "title": "학사일정 관리",
      "domainId": "education",
      "roleId": null,
      "origin": {
        "kind": "site",
        "title": "학사일정",
        "role": "배정 전",
        "detail": "사이트 사이드바 기준 추가 업무 · 원문에 없는 보완 항목"
      }
    },
    {
      "id": "site-fin-01",
      "title": "예산현황 관리",
      "domainId": "finance",
      "roleId": null,
      "origin": {
        "kind": "site",
        "title": "예산현황",
        "role": "배정 전",
        "detail": "사이트 사이드바 기준 추가 업무 · 원문에 없는 보완 항목"
      }
    },
    {
      "id": "site-fin-03",
      "title": "품의·지출 관리",
      "domainId": "finance",
      "roleId": null,
      "origin": {
        "kind": "site",
        "title": "품의·지출",
        "role": "배정 전",
        "detail": "사이트 사이드바 기준 추가 업무 · 원문에 없는 보완 항목"
      }
    },
    {
      "id": "site-fin-05",
      "title": "강사비 관리",
      "domainId": "instructors",
      "roleId": null,
      "origin": {
        "kind": "site",
        "title": "강사비",
        "role": "배정 전",
        "detail": "사이트 사이드바 기준 추가 업무 · 원문에 없는 보완 항목"
      }
    },
    {
      "id": "site-fin-06",
      "title": "정산·보고 관리",
      "domainId": "finance",
      "roleId": null,
      "origin": {
        "kind": "site",
        "title": "정산·보고",
        "role": "배정 전",
        "detail": "사이트 사이드바 기준 추가 업무 · 원문에 없는 보완 항목"
      }
    },
    {
      "id": "site-hr-04",
      "title": "연차·복무 관리",
      "domainId": "hr",
      "roleId": null,
      "origin": {
        "kind": "site",
        "title": "연차·복무",
        "role": "배정 전",
        "detail": "사이트 사이드바 기준 추가 업무 · 원문에 없는 보완 항목"
      }
    },
    {
      "id": "site-hr-05",
      "title": "출장·여비 관리",
      "domainId": "hr",
      "roleId": null,
      "origin": {
        "kind": "site",
        "title": "출장·여비",
        "role": "배정 전",
        "detail": "사이트 사이드바 기준 추가 업무 · 원문에 없는 보완 항목"
      }
    },
    {
      "id": "site-ops-01",
      "title": "월중계획·행사 관리",
      "domainId": "operations",
      "roleId": null,
      "origin": {
        "kind": "site",
        "title": "월중계획·행사",
        "role": "배정 전",
        "detail": "사이트 사이드바 기준 추가 업무 · 원문에 없는 보완 항목"
      }
    },
    {
      "id": "site-ops-05",
      "title": "자원봉사 관리",
      "domainId": "operations",
      "roleId": null,
      "origin": {
        "kind": "site",
        "title": "자원봉사",
        "role": "배정 전",
        "detail": "사이트 사이드바 기준 추가 업무 · 원문에 없는 보완 항목"
      }
    },
    {
      "id": "site-doc-05",
      "title": "기초자료 연결 관리",
      "domainId": "documents",
      "roleId": null,
      "origin": {
        "kind": "site",
        "title": "기초자료 연결",
        "role": "배정 전",
        "detail": "사이트 사이드바 기준 추가 업무 · 원문에 없는 보완 항목"
      }
    },
    {
      "id": "site-doc-01",
      "title": "문서양식 관리",
      "domainId": "documents",
      "roleId": null,
      "origin": {
        "kind": "site",
        "title": "문서양식",
        "role": "배정 전",
        "detail": "사이트 사이드바 기준 추가 업무 · 원문에 없는 보완 항목"
      }
    },
    {
      "id": "site-doc-02",
      "title": "공문수발 관리",
      "domainId": "documents",
      "roleId": null,
      "origin": {
        "kind": "site",
        "title": "공문수발",
        "role": "배정 전",
        "detail": "사이트 사이드바 기준 추가 업무 · 원문에 없는 보완 항목"
      }
    },
    {
      "id": "site-doc-03",
      "title": "공유자료 관리",
      "domainId": "documents",
      "roleId": null,
      "origin": {
        "kind": "site",
        "title": "공유자료",
        "role": "배정 전",
        "detail": "사이트 사이드바 기준 추가 업무 · 원문에 없는 보완 항목"
      }
    },
    {
      "id": "site-eval-01",
      "title": "교육실적 관리",
      "domainId": "evaluation",
      "roleId": null,
      "origin": {
        "kind": "site",
        "title": "교육실적",
        "role": "배정 전",
        "detail": "사이트 사이드바 기준 추가 업무 · 원문에 없는 보완 항목"
      }
    },
    {
      "id": "site-eval-03",
      "title": "평가증빙 관리",
      "domainId": "evaluation",
      "roleId": null,
      "origin": {
        "kind": "site",
        "title": "평가증빙",
        "role": "배정 전",
        "detail": "사이트 사이드바 기준 추가 업무 · 원문에 없는 보완 항목"
      }
    },
    {
      "id": "site-eval-04",
      "title": "제출보고서 관리",
      "domainId": "evaluation",
      "roleId": null,
      "origin": {
        "kind": "site",
        "title": "제출보고서",
        "role": "배정 전",
        "detail": "사이트 사이드바 기준 추가 업무 · 원문에 없는 보완 항목"
      }
    },
    {
      "id": "site-ops-06",
      "title": "회의 관리",
      "domainId": "operations",
      "roleId": null,
      "origin": {
        "kind": "site",
        "title": "회의 관리",
        "role": "배정 전",
        "detail": "사이트 사이드바 기준 추가 업무 · 원문에 없는 보완 항목"
      }
    }
  ]
};

export function createInitialDutyPlan(): DutyPlan {
  return validateDutyPlan(seed);
}

const originalTasks = seed.tasks.filter(task => task.origin.kind === "hwp");
export const dutySourceNote = {
  filenameDate: "2025.06.10",
  documentDate: "2025.04.01",
  source: "사용자 제공 업무분장표",
  leafCount: originalTasks.length,
  assignedLeafCount: originalTasks.filter(task => task.domainId !== null && task.roleId !== null).length,
  unclassifiedLeafCount: originalTasks.filter(task => task.domainId === null && task.roleId === null).length,
  siteProposalCount: seed.tasks.filter(task => task.origin.kind === "site").length,
  totalTaskCount: seed.tasks.length,
} as const;
