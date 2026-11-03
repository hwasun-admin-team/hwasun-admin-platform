# 테스트 배포 및 원본 관리

## 승인 범위

비공개 `wngk1149-spec/hwasun-admin-platform`의 별도 개발 브랜치 정상 push와 **새** Sites 테스트 사이트를 승인받았습니다. main 변경/merge/force push, 유료 변경, 실제 사용자 초대, 계정/비밀키/서비스계정 생성은 하지 않습니다.

GitHub 원본 브랜치: `codex/admin-foundation`.
브랜치 주소: https://github.com/wngk1149-spec/hwasun-admin-platform/tree/codex/admin-foundation
최종 커밋은 `git rev-parse HEAD`와 `git ls-remote origin refs/heads/codex/admin-foundation`의 일치로 확인합니다. 원격 main은 초기 `9a3da471ea25dd3119d5389c61c3352b08cfde44`를 유지해야 합니다.

## Sites 등록 결과와 배포 차단

새 Site를 한 번만 생성했습니다. `.openai/hosting.json`에 ID를 보존했습니다.

- Site ID: `appgprj_6ae94f0251048191b9645ccf5f5eca2d`
- 등록 상태: active. **배포 succeeded를 뜻하지 않습니다.**
- 예상 URL: `https://hwasun-admin-review-20261103.parkjuha.chatgpt.site` — 등록 응답의 예상 주소일 뿐, 공유 가능한 배포 완료 주소가 아닙니다.
- 소스 인증: `auth_mode=http_extra_header`, 토큰 포함 응답.
- 처리: token 없는 work_proxy만 허용한다는 사용자 부재 중 승인 경계에 따라 소스 동기화/저장/배포를 중단했습니다. 토큰을 출력하거나 터미널·파일·환경변수·다른 도구로 전달하지 않았습니다.
- 소스 mirror push 없음, 저장된 Site 버전/소스 SHA/배포 ID 없음. GitHub와 Sites SHA 대응 관계는 아직 생성되지 않았습니다.
- 사이트를 재생성하거나 인증모드/URL/audience를 우회 변경하지 않았습니다. 유료 서비스 변경 없음.

이 차단은 배포 도구가 실패한 결과나 불확실한 게시가 아니라 **인증 경계 때문에 게시를 시도하지 않은 상태**입니다. 기존 함께배움 사이트와 DB는 변경하지 않았습니다.

## 배포 안전장치

production 빌드는 항상 공용 DB 모드입니다. `VITE_DATA_MODE=demo`를 지정하거나 URL에 demo 파라미터를 붙여도 production에서는 체험 역할 전환이 없습니다. URL/publishable 키가 없거나 잘못되면 자료/쓰기를 차단합니다. 가상 공유 저장 성공으로 대체하지 않습니다.

로컬 개발 서버의 demo는 명확한 가상자료/브라우저 임시저장 표시와 함께 유지합니다. 실제 회원 자료는 Supabase 인증 및 DB RLS로 제한하며 UI 버튼 숨김을 권한 통제로 삼지 않습니다. 허구 샘플 수업 화면은 공개될 수 있으나 실제 교육생/직원 자료는 없습니다.

재개 시 기존 Site ID를 사용하고 native 성공 상태, 정확한 Site 버전·source SHA·URL을 확인해야 합니다. work_proxy 소스 workflow를 사용할 수 있다면 GitHub 원본 커밋과 mirror 커밋의 대응을 기록하고, 해당 커밋에서 만든 동일 산출물을 저장·배포합니다. 이번 작업에서는 mirror가 생성되지 않았습니다.

## 검증과 다음 단계

설치(`npm ci`), 타입 검사와 빌드가 통과했습니다. 초기 게시 준비 당시 자동시험 40개가 통과했습니다. 후속 품질 수정에서는 타입/빌드, `npm test` 25개(SQL 모의 10개 포함), 데스크톱/모바일 10개, DB 구성 누락 차단 1개, 인증 HTTP 모의 8개, production demo 차단 1개를 다시 검사했습니다. 최종 결과는 아래 품질 수정 기록을 봅니다.

구현 커밋 `1d9d09b09e6cfa09a83b0eb393b641d1581901bc`의 정상 push와 같은 원격 브랜치 SHA를 확인했습니다. 이후 문서 결과 기록 커밋도 같은 개발 브랜치로 정상 push하며 최종 SHA는 완료 보고와 원격 조회로 확인합니다. 원격 main이 초기 SHA 그대로인 것을 확인했습니다. 추적 파일 40개에서 금지 경로/비밀키 시그니처 0건, `.env.local` git 제외를 확인했습니다. PR은 만들지 않았습니다. 실제 호스팅 URL 시험은 배포 전이므로 미실시입니다. 실제 두 사용자 인증·자료 교환도 미실시이며 [복귀 후 안내서](two-user-check.md)의 NOT-RUN 표를 사용합니다.

## 후속 품질 수정 검사

회원 조회의 서비스/네트워크 오류는 재시도 안내로, 성공한 빈 결과는 비회원 안내로 구분합니다. 원본 오류 상세는 화면에 노출하지 않습니다. 검수·답변·의견의 요청 UUID는 저장 확정 후 해제하며, 응답이 불확실한 재시도에서는 유지합니다.

HTTP 모의 브라우저 회귀검사는 통과 → 수정 필요 → 통과의 최신 결과, 연속 두 번 클릭의 단일 저장, 서버 저장 후 응답 유실 시 같은 UUID 재시도, 저장 성공 후 조회 실패 시 다시 불러온 뒤 새 행동에 새 UUID 사용을 확인합니다. 회원 조회 실패 복구와 기존 계정 격리 검사도 포함합니다. 모두 모의시험이며 실제 로그인 A/B 시험을 대신하지 않습니다.

최종 재검사 결과: `npm run typecheck`, `npm run build`, 위 자동시험 총 45개와 `git diff --check` 모두 통과했습니다. 실제 DB/인증/배포 변경은 없으며 실제 A/B는 NOT-RUN입니다.
