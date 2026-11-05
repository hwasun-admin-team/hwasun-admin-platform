# 공통 AI 작업 지침

## 중간점검 개선 — 2026-11-05 추가 사용자 지시

- 현재 사용자는 지금까지의 방향·목적·역할을 점검하고 사이트에 반영하는 개선과 최적화를 요청했습니다. 이 요청 범위의 소스 수정·검사·정상 push·PR·develop 통합과 검증된 버전의 release/production 반영·기존 Site 후속 게시를 승인합니다.
- 기존 Site ID·주소·공개 범위·승인된 빌드 설정을 유지합니다. main 변경·요금제 변경·실제 기관 자료 입력은 포함하지 않습니다.
- 아래 token 없는 work_proxy만 허용하는 Sites 소스 인증 지침은 유지합니다. 해당 경로가 제공되지 않으면 소스 개선·검사·PR을 먼저 완료하고 게시 제약을 기록합니다.

## 신뢰된 공동개발 운영 — 2026-11-05 사용자 지시 반영

- 소유자와 OHJOOHEE, wwemy28-dev는 같은 코드 검토 절차로 작업하는 신뢰된 동업자입니다. 서비스의 실제 권한과 문서상 역할은 구분합니다.
- wwemy28-dev(wemmy)는 교육팀·교육일지와 교육 기능 전반을, OHJOOHEE(ohjuhee)는 행정팀·예산 전반을 주도합니다. wngk1149-spec은 두 분야를 통합하는 전체관리자로 우선순위·공통 기준·운영 준비를 조율합니다.
- 주도 분야는 수정 권한의 제한이 아닙니다. 두 동업자 모두 다른 분야의 개발·검토에 참여하며 CODEOWNERS는 세 사람 공동으로 유지합니다. 상세 책임은 docs/collaboration/TEAM-ROLES.md, 다섯 단계와 착수 순서는 docs/collaboration/NEXT-WORK.md를 읽습니다. 일반 업무 PR은 상호 검토하고 공통 정책·분야 간 충돌은 전체관리자와 조정합니다.
- 이 지시는 공동개발 구조의 구현·정상 push·PR 작성·develop 통합을 승인합니다. 아래 과거의 merge 금지는 이 공동개발 설정 작업의 develop 통합에는 적용하지 않습니다. main 변경·공개 사이트 재배포·유료 전환은 이번 구조 설정에 포함하지 않습니다.
- 개발 시작점은 공개 버전 7의 원본 5fd7a20633c80eefb9b7834cd22603b79d75a864입니다. develop 생성과 설정 PR 통합이 완료되면 최신 origin/develop을 기준으로 새 작업을 시작합니다. 실제 원격 적용 여부는 docs/collaboration/SETUP-STATUS.md를 읽습니다.
- 각 작업은 collab/<GitHub계정>/<소문자-작업명>과 별도 clone/worktree에서 수행합니다. team:worktree와 team:hooks를 사용하고 공유 디렉터리에서 브랜치를 바꾸며 동시 작업하지 않습니다.
- 공유 브랜치 main, develop, release/*에 직접 push하지 않습니다. 통합은 다른 동업자의 검토와 collaboration-check 통과 후 PR로 수행합니다. 공유 이력 강제 push·브랜치 삭제·다른 사람의 미커밋 변경 덮어쓰기를 하지 않습니다.
- 시작 전 GitHub 작업에 담당자·수정 범위·완료 조건을 정합니다. 공통 모델·인증·DB·src/main.ts·src/style.css를 함께 수정할 때 먼저 범위를 조정합니다.
- 검증은 typecheck, test, test:team, build 및 관련 e2e 결과를 구분해 기록합니다. GitHub 서버 보호 미지원 상태에서 로컬 훅과 CODEOWNERS를 강제 권한 통제로 설명하지 않습니다.
- 릴리스는 docs/collaboration/OPERATIONS.md를 따릅니다. Github push와 Sites 배포는 별개이며 한 번에 하나의 릴리스만 게시합니다. 기존 Site ID와 빌드 시점의 공개 DB 설정을 보존합니다.

## 기존 앱·자료 보호 지침

- 대상은 hwasun-admin-team/hwasun-admin-platform뿐입니다. 이전 개인 저장소 경로 wngk1149-spec/hwasun-admin-platform은 같은 저장소의 이전 주소입니다. 함께배움 저장소와 운영 DB에 접근·변경하지 않습니다.
- 먼저 README와 docs를 읽습니다. 변경 이유와 실행한 검사를 한국어로 설명합니다.
- 실제 개인정보와 비밀키를 코드·시험·로그·의견에 넣지 않습니다. .gitignore를 유지하며 .env와 인증파일을 커밋하지 않습니다.
- 가상자료, DB 미연결, 브라우저 임시저장, 권한 미구현 표시를 제거하지 않습니다. 실제 연결을 검증한 경우에만 상태를 변경합니다.
- 로드맵·진행표·대시보드는 하나의 작업 데이터에서 파생합니다. 별도 숫자를 하드코딩하지 않습니다.
- 위치 피드백의 page/version/target을 보존합니다. 대상 ID를 임의로 재사용하지 않으며 화면 의미 변경 시 버전을 올립니다. 이전 의견을 덮어쓰지 않습니다.
- 외부 입력은 HTML에 넣기 전 이스케이프합니다. 버튼·레이블·키보드 초점을 유지합니다.
- 저장소 접근은 repository 경계를 사용합니다. 향후 서버는 사용자별 인증·RLS·충돌 처리를 구현해야 합니다. 클라이언트 역할 선택은 보안이 아닙니다.
- 코드 수정 권한은 교육생 자료 열람권한을 부여하지 않습니다.
- 변경 후 typecheck, test, build 및 관련 e2e를 실행합니다. 실패/미실시 항목을 숨기지 않습니다.
- 추가 승인: hwasun-admin-dev (gbqmrsyjxdoyusfcjlna)의 공동제작 테이블/RLS/앱 연결 및 가상 검증. 새 연결 link_6ae9482c931481919bfc52d4bfddbe18만 사용합니다. 접근 거절을 다른 연결·자격증명으로 우회하지 않습니다.
- 추가 승인: 이 비공개 GitHub 저장소의 별도 개발 브랜치 정상 push와 새 Sites 테스트 사이트 배포. main/merge/force push는 금지합니다. Sites 소스 인증은 token 없는 work_proxy만 허용하며 token-bearing 응답은 전달/사용하지 말고 해당 배포를 중단합니다.
- 다른 DB 수정, 실제 사용자 초대, 유료 변경, 비밀키 생성·전송은 범위 밖입니다. 실제 로그인 계정 시험은 별도 승인된 계정/인증 경로가 필요합니다.
