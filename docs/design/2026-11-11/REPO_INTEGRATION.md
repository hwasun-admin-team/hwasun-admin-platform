# 기존 저장소 연결 및 Codex 구현 인계

- 작성 기준일: **2026-11-11, Asia/Seoul**
- 저장소: **`hwasun-admin-team/hwasun-admin-platform`**
- 기준 브랜치: **`develop`**
- 기준 커밋: **`89ae0e7fdb592e6ababeece9c9dd06d4dfe5673b`**
- 이번 작업: 기존 코드·문서의 읽기 점검과 후속 구현 설계. **앱 코드 변경, DB 접근·변경, 배포, 운영 기능 검증은 수행하지 않음.**
- 적용 상태: 아래의 ‘현재’는 읽은 코드·문서에서 확인한 내용이며, ‘권장’과 P0/P1은 후속 구현 제안이다. 이 문서 작성이 기능 구현이나 권한 부여를 뜻하지 않는다.

## 1. 확인한 자료

다음 파일과 실제 라우팅·탐색·대시보드 소스를 대조했다.

- [AGENTS.md](https://github.com/hwasun-admin-team/hwasun-admin-platform/blob/89ae0e7fdb592e6ababeece9c9dd06d4dfe5673b/AGENTS.md)
- [README.md](https://github.com/hwasun-admin-team/hwasun-admin-platform/blob/89ae0e7fdb592e6ababeece9c9dd06d4dfe5673b/README.md)
- [docs/practical-workspace-mapping.md](https://github.com/hwasun-admin-team/hwasun-admin-platform/blob/89ae0e7fdb592e6ababeece9c9dd06d4dfe5673b/docs/practical-workspace-mapping.md)
- [docs/document-workroom.md](https://github.com/hwasun-admin-team/hwasun-admin-platform/blob/89ae0e7fdb592e6ababeece9c9dd06d4dfe5673b/docs/document-workroom.md)
- `src/workspace-route.ts`, `src/workspace-navigation.ts`, `src/practical-workspace.ts`, `src/main.ts`
- `src/account-labels.ts`, `src/model.ts`, `src/owner-dashboard.ts`
- `src/document-workroom.ts`, `src/document-cloud-repository.ts`, `package.json`

후속 작업은 이 기준 커밋을 과거 증거로 보존하되, 실제 착수 시 최신 `origin/develop`과 최신 `AGENTS.md`·업무 기준을 다시 확인한다. 이후 수정된 파일을 과거 커밋으로 덮어쓰지 않는다.

## 2. 가장 중요한 구현 경계

### 2.1 현재 공동개발 역할과 새 업무 역할은 다르다

**현재:** `src/account-labels.ts`의 `coordinator / developer / reviewer`는 각각 전체 관리자·개발 담당자·검토 참여자로 표시되는 공동개발 프로젝트 역할이다.

**후속 설계:** 원장·직원·외부강사를 이 세 값의 이름만 바꾸어 구현하지 않는다. 기관 업무 역할과 분야별 권한을 별도 모델로 두고, 공동개발 참여 자격과 기관 자료 접근 자격을 분리한다. 구체적으로 업무 역할, 업무 권한, 접근 범위(기관·사업·반·본인), 적용 기간을 검증하는 계약을 마련한다.

### 2.2 기존 dashboard는 개발 현황 화면이다

**현재:** `?view=dashboard`는 `src/owner-dashboard.ts`에서 개발 작업의 막힘·검수·결정 대기·의견을 집계하는 ‘책임자 대시보드’다. 원장의 실무 결재·예산·교육 현황 화면이 아니다.

**후속 설계:** 원장·직원·외부강사 대시보드에 새 경로를 추가한다. 기존 `dashboard`는 개발·개선 영역에서 계속 접근할 수 있게 보존한다. 업무 대시보드와 개발 대시보드의 처리 건수·완료율을 섞지 않는다.

## 3. 실제 파일 위치와 재사용 기준

| 목적 | 현재 실제 파일 | 후속 구현 지침 |
| --- | --- | --- |
| 주소와 화면명 매핑 | `src/workspace-route.ts` | 새 화면 추가·이전 주소 별칭 관리 |
| 왼쪽 메뉴·모바일 이동 | `src/workspace-navigation.ts` | 새 업무 메뉴 체계 적용, 권한별 탐색 구성 |
| 상단 탭·업무 흐름·홈 | `src/practical-workspace.ts` | 현 설계 안내와 실제 업무 화면 구분 유지 |
| 공통 렌더·이벤트·인증 연결 | `src/main.ts` | 큰 파일 일괄 재작성 대신 메뉴·대시보드 모듈을 분리해 연결 |
| 공통 디자인 | `src/style.css` | 기존 문서 편집기·대화상자 스타일 영향 확인 |
| 실제 교육일지 | `src/document-workroom.ts` | 문서 작업실을 유지하고 수업·결재 메타데이터 연결 확장 |
| 다중 파일 열기 | `src/document-file-import.ts` | 파일별 오류·정상 파일 보존·미저장 편집 상태 재사용 |
| 공동 문서 저장 | `src/document-cloud-repository.ts` | 프로젝트 범위·원본/버전·충돌 처리 계약 보존 |
| HWP/HWPX·PDF | `src/document-hangul-engine.ts`, `src/document-pdf-engine.ts` | 기존 형식 처리 보존. 새 편집기로 무조건 교체하지 않음 |
| 예산 연습 화면 | `src/budget-workspace.ts`, `src/budget-workspace-ui.ts` | 기능·계산 논리 검토 후 이관. 연습 데이터를 실제 운영 원장으로 자동 승격하지 않음 |
| 결재 시연 | `src/approval-demo.ts`, `src/approval-ui.ts` | 상태 흐름 참고용. 운영 결재 데이터로 자동 전환하지 않음 |
| 개발 로드맵·진행 | `src/model.ts`, `src/project-roadmap.ts`, `src/owner-dashboard.ts` | 동일 `State`에서 집계하는 방식 유지 |

## 4. 현재 주소와 새 화면 구조의 대응

아래에서 ‘기존 view’는 실제 소스로 확인했다. 새 주소는 **구현 권장 경로**이며, 최종 `screen-catalog.json`의 화면 ID·경로 계약과 대조하여 반영한다. 기존 링크는 호환 경로 또는 안내로 보존한다.

| 기존 `view` | 현재 기능 | 새 설계에서 배치·연결 |
| --- | --- | --- |
| `home` | 업무 안내 홈 | 로그인 후 업무 역할별 새 대시보드로 연결. 방문자는 안내·가입 대기 |
| `dashboard` | 개발 책임자 대시보드 | 개발·개선의 관리 현황으로 보존 |
| 신규 | 원장 업무 홈 | 권장 `dashboard-director` → DASH-01 |
| 신규 | 직원 업무 홈 | 권장 `dashboard-staff` → DASH-02 |
| 신규 | 외부강사 업무 홈 | 권장 `dashboard-instructor` → DASH-03 |
| `education-journal` | 실제 문서 작업실 | EDU-06의 대표 경로로 그대로 유지 |
| `education-shared` | 이전 공동 일지 주소 | 현재처럼 `DocumentWorkroom`로 연결하는 별칭 유지 |
| `enrollment` | 교육생·배정 설계 | EDU-02/EDU-04로 세분화. 이전 링크는 교육생 화면에서 배정으로 이어지는 안내 제공 |
| `education` | 교육운영 흐름 안내 | 교육운영 허브·도움말로 보존 |
| `budget`, `budget-workspace` | 예산 흐름·가상 연습 | FIN-01~06으로 확장하되 연습 데이터 구분 |
| `instructors` | 강사·지급 흐름 | HR-02/03과 FIN-05 연결 |
| `documents` | 결재·공문 설계 | 전자결재와 DOC-02로 나누고 기존 주소에 선택 안내 |
| `travel` | 출장·복무 설계 | HR-04/05로 나누고 기존 링크 유지 |
| `meals` | 급간식 설계 | OPS-02 |
| `inventory` | 물품 설계 | OPS-03 |
| `evaluation` | 평가 설계 | EVAL 영역 |
| `roadmap`, `tasks`, `feedback` | 개발 계획·작업·의견 | DEV-01/02/03에서 기존 상태·기록·링크 유지 |
| `foundation` | `start.md` 원문 | DEV-04에서 `#start-*` 딥링크 보존 |
| `account`, `signup`, `permissions` | 계정·가입·프로젝트 안내 | 새 로그인·내정보·권한관리와 연결하되 기존 콜백 경로 보존 |
| `approval-demo`, `lesson-review`, `collaboration-demo` | 가상 시연·샘플 | 개발·개선 안에서 명확하게 구분하여 유지 |
| `ai-development`, `control`, `development`, `approvals`, `participation`, `decisions`, `briefing` | 기존 업무실·공동개발 안내·결정 | 새 메뉴에서 접근할 위치를 정하고 기존 직접 주소는 보존. 실무 처리 완료로 표기를 바꾸지 않음 |

현재 라우트의 기본 동작은 `view`가 없거나 알려지지 않은 값이면 ‘안내’ 화면으로 가는 것이다. 새 업무 라우트 도입 시 오타·권한 없음·알 수 없는 경로의 상태를 의도적으로 정하고, 접근 권한 없는 문서를 단순 홈 이동으로 숨기지 않도록 오류 안내도 설계한다.

## 5. P0: 공통 화면과 접근 구조

1. 최신 `origin/develop`에서 개인 작업 브랜치와 별도 디렉터리를 생성한다. 브랜치는 현재 저장소 규칙 `collab/<GitHub계정>/<소문자-작업명>`을 따른다.
2. 화면 카탈로그의 ID·경로·메뉴·접근 조건을 공통 구성으로 작성한다. 표시명과 내부 ID를 분리한다.
3. 공통 왼쪽 메뉴·상단 세부 탭·검색·알림·내정보 영역을 구현한다. 원장·직원·외부강사에 필요한 메뉴만 표시한다.
4. 역할별 업무 대시보드를 추가한다. 실제 수치가 연결되기 전에는 `조회 전 / 미연결 / 0건 / 오류`를 구분한다. 가상 수치를 실제 집계처럼 표시하지 않는다.
5. 공동개발 역할과 별도로 업무 역할·업무 권한·범위를 설계한다. 화면 가리기와 직접 URL·서버·데이터 접근 검증을 분리하지 않는다.
6. 기존 URL·해시·뒤로/앞으로·새로고침·미저장 문서 이탈 방지를 검증한다.

P0 완료는 실사용자 운영·결재·지급 완료를 뜻하지 않는다. 아직 연결되지 않은 데이터는 정직하게 상태를 표시하면서 P1 흐름으로 연결한다.

## 6. P1: 첫 실제 업무 두 흐름

### 교육 흐름

학기·강좌·예정 회차 → 출결·출강 → 실제 일지 문서 연결 → 제출 → 검토·반려·확정

- 교육생 기본정보, 학기 등록, 적용일별 수강배정을 분리한다.
- 일지·출석·출강은 같은 수업회차 ID를 참조한다.
- 실제 시계시간·교시·인정시수·강사비 산정시간을 구분한다.
- 기존 문서 본문 편집과 원본·수정본 보존을 유지한다.
- 미제출 건수는 예정 회차·휴강·취소·제출기한을 대조해 집계한다.

### 행정 흐름

예산 항목 → 품의 → 검토·승인 → 실제 지출 기록 → 증빙 대조 → 잔액 조회

- 실제 지출과 예정 지출을 분리한다.
- 결재 승인은 실제 송금·지출 증빙을 대신하지 않는다.
- 교육청·지자체 사업을 독립적으로 관리하고 사업별 재원·대응 조건을 설정한다.
- 중복 청구·중복 증빙·취소·정정 이력을 확인한다.

### 두 흐름의 연결

`수업회차ID`, `문서ID·버전`, `계약ID`, `거래ID`를 참조한다. 일지 제출·출강 확정·강사비 산정·지급 확인을 별도 상태로 관리한다. 정정으로 원천 자료가 바뀌었을 때 이미 확정된 행정 기록을 자동 덮어쓰지 않고 재검토 대상으로 남긴다.

## 7. 보존해야 할 기능과 주의점

1. **문서 작업실을 일반 폼 입력 방식으로 대체하지 않는다.** 실제 업로드 문서 보관함·본문/표 편집·원본/수정본 구조를 유지한다.
2. 문서 보관함은 빈 상태로 시작한다. 기존 가상 수업·연습 문서를 자동 업로드하거나 실제 기록으로 바꾸지 않는다.
3. HWP/HWPX의 완전 호환, PDF 기존 본문 편집, 결재 효력, 자동 지급을 이미 제공한다고 표시하지 않는다.
4. `src/model.ts`의 `State`는 개발 작업·의견·결정 모델이다. 실제 교육생·예산 데이터를 이 모델에 무리하게 섞지 않는다.
5. 미연결을 0건으로 표시하지 않는다. 기존 개발 대시보드도 조회 전 수치를 `—`로 처리한다.
6. 문서 저장의 `expectedRevision`, 계정·프로젝트 전환 시 상태 제거, 비공개 파일 접근, 저장 충돌 처리를 유지한다.
7. `auth-callback.ts`, `pageUrl()`의 인증 콜백 정리 동작과 초안·이탈 처리를 보존한다.
8. 현재 앱은 Vite + TypeScript다. UI 설계 변경만을 이유로 Next.js 등으로 재구축하지 않는다.
9. Cloudflare 미리보기, Sites 게시, GitHub 개발 권한, 앱 자료 권한을 같은 권한으로 취급하지 않는다.
10. 문서 내려받기와 공동 보관함 저장을 구분한다. 이 창에서 연 파일이 자동으로 공유되지 않는 계약을 유지한다.
11. 문서·편집기 자원을 외부 데모·변환 서비스로 보내는 경로를 추가하지 않는다. 실제 기관 자료를 소스·시험·로그·개인 AI 프롬프트에 넣지 않는다.
12. 소프트웨어 모의검사 결과와 독립된 실계정 시험·배포 확인·운영 전환을 구분한다.

## 8. 검수 명령과 범위

저장소 기본 게이트는 다음이다. 이 점검 문서 작성 과정에서 아래 검사를 실행하지는 않았다.

```sh
npm run typecheck
npm test
npm run test:team
npm run build
```

| 변경·확인 범위 | 저장소의 검수 명령 |
| --- | --- |
| 관련 화면 흐름 | `npm run test:e2e` |
| 계정 관련 변경 | `npm run test:auth-ui` |
| DB 미연결 시 쓰기 차단 | `npm run test:cloud-ui` |
| 실제 게시된 화면 점검 | `npm run test:production-ui` |
| Cloudflare 미리보기 구조를 바꾼 경우 | `npm run test:cloudflare`, `npm run test:collaboration-ui` |

설계 변경에 필요한 의미 있는 검수는 다음에 집중한다.

- 역할별 메뉴와 직접 URL·API 접근 경계
- 조회 전·빈 결과·오류·권한 회수 상태
- 이전 주소와 `#start-*` 링크, 뒤로/앞으로·새로고침 복원
- 문서 미저장 이탈·동시 저장 충돌·계정 전환 후 이전 자료 제거
- 반려 후 수정·새 버전 재상신과 과거 승인본 보존
- 같은 회차의 중복 산정 방지, 실제 지출·예정 지출 구분
- 화면·인쇄·집계의 같은 원천 데이터 사용

모의 로그인 시험 통과를 실제 두 계정 공유·권한 검증 완료로 보고하지 않는다. 실행·통과·실패·미실시를 분리하고 최종 커밋에 대한 검증 기록을 남긴다.

## 9. Codex 착수 안내

1. 이 패키지의 `DESIGN_HANDOFF.md`, `SCREEN_SPEC.md`, `screen-catalog.json`과 이 문서를 읽는다.
2. 실제 작업 저장소의 최신 `AGENTS.md`, `README.md`, `docs/collaboration/TEAM-ROLES.md`, `docs/collaboration/NEXT-WORK.md`를 읽는다.
3. 설계 패키지와 최신 앱 코드의 차이를 먼저 확인한다. 기존 문서 작업실·인증·저장 계약을 유지한 채 P0를 작은 변경으로 적용한다.
4. 화면별 구현 상태를 기록하고 P1의 교육·행정 흐름을 각각 완성한 다음 연결한다.
5. 설계 검토, 구현, 테스트, 통합, 게시, 실제 운영 검증을 구분하여 보고한다.

이 문서는 후속 구현의 근거와 계획이며 사이트 적용 완료 보고서가 아니다.
