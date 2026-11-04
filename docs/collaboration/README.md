# GitHub 중심 공동개발 준비안

작성: 2026-11-04 UTC. 별도 문서 브랜치에서 검토하는 협업 준비안입니다. 병합·배포·참여자 초대는 이 문서의 작성으로 실행되지 않습니다.

## 유지할 구조

- 공통 코드와 설계: 기존 비공개 GitHub 저장소 `wngk1149-spec/hwasun-admin-platform`.
- 데이터: 기존 Supabase. 코드 개발 권한과 실제 자료 열람 권한은 별개입니다.
- AI: 참여자 개인 계정의 Codex Cloud 또는 각자의 로컬 AI 개발 환경. 개인 대화가 자동으로 합쳐지는 공동 채팅방이 아니라, GitHub의 작업·문서·PR로 결과를 공유하는 방식입니다. 모든 참여자가 같은 도구를 쓸 필요는 없습니다. 무료 계정을 피드백 전용으로 고정하지 않고 각자의 도구별 참여 가능 여부를 확인합니다.
- Lovable, ChatGPT Business, 종량제 AI API, 구독 우회 브리지, 자동 크레딧 충전을 도입하지 않습니다.

## 확인한 저장소 상태

- 개인 소유 비공개 저장소이며 연결에서 읽기가 성공했습니다. 저장소 응답의 현재 사용자 권한은 admin/push/pull=true입니다. 이것이 모든 관리 API 호출 가능성을 보장하지는 않습니다.
- 기본 브랜치 main: `9a3da471ea25dd3119d5389c61c3352b08cfde44`. README만 있습니다.
- 실제 개발 브랜치 codex/admin-foundation: `1cabc7ef2a4b96a76f6657224ba0043de55ad805`. main보다 34개 커밋 앞서며 뒤처진 커밋은 없습니다.
- 두 브랜치 모두 API 응답상 protected=false. 조회 시점에는 열린 PR이 없었습니다. 이후 이 안내를 위한 문서 PR은 별도로 생길 수 있습니다.
- Issues와 PR이 켜져 있습니다. 자동 병합과 병합 후 브랜치 자동 삭제는 꺼져 있습니다.
- 협업자 명단, 사용자별 Codex 사용 가능 여부, 요금제, 연결 권한은 확인하지 않았습니다. 참여자 초대나 권한 변경을 하지 않았습니다.

## 시작 순서

1. 소유자가 참여자의 정확한 GitHub 사용자명과 코드 접근 범위를 확인하고 초대를 승인합니다. 개인 저장소의 협업자는 프로젝트 전체 코드 접근을 얻으므로 분야별 폴더만 비공개로 숨길 수 있다고 설명하면 안 됩니다.
2. 각 참여자는 자기 GitHub 계정으로 초대를 수락합니다. Codex Cloud 사용자는 자기 ChatGPT 계정에 GitHub를 연결하고 저장소 선택에 대상이 실제로 보이는지 확인합니다. 다른 도구의 참여자는 해당 도구의 저장소 연결 방법을 사용합니다. 연결의 추가 권한 승인은 각 계정에서 처리합니다.
3. Codex Cloud를 사용할 참여자는 Work in > Cloud > Select environment > Create environment에서 대상 저장소를 선택해 각자 환경을 준비합니다. 다른 도구의 참여자는 해당 도구로 같은 저장소·기준 브랜치를 사용합니다. 기본 main에는 앱이 없으므로 설치 전에 반드시 아래 기준 브랜치를 확인합니다.
4. 공통 시작점은 현재 `codex/admin-foundation`의 위 SHA입니다. main이나 기존 개발 브랜치에 바로 쓰지 않고 `collab/<github-id>/<task>` 같은 새 개인 작업 브랜치에서 작업합니다. 실제 브랜치 생성과 push 전에는 승인 범위를 확인합니다.
5. 작업마다 목표·담당자·수정 파일·완료 조건을 GitHub 작업에 정리합니다. 공유 파일 `src/main.ts`, `src/style.css`, 공통 모델·인증·DB 스키마는 담당을 먼저 조정합니다.
6. PR의 base를 main으로 두지 말고 소유자가 정한 통합 브랜치로 명시합니다. 현 상태에서는 codex/admin-foundation이 후보이며 변경은 아직 통합·적용하지 않았습니다. main 변경/merge/force push 금지라는 기존 지침은 유지합니다.
7. 검증 결과를 PR에 남기고 소유자가 통합 여부를 결정합니다. 배포와 DB 변경은 별도 승인합니다.

## 비용과 보안 경계

GitHub Free에서도 비공개 저장소에 무제한 협업자를 둘 수 있습니다. 그러나 비공개 저장소의 보호 브랜치·필수 PR 승인은 유료 기능에 포함됩니다. 이 구조의 규칙 문서는 협업 약속이며 기술적인 main 보호가 아닙니다. 실제 GitHub 요금제는 아직 확인하지 않았습니다.

Codex Cloud는 Plus/Pro 같은 개인 플랜으로도 접근하는 공식 경로가 있으므로 Business가 필수인 것은 아닙니다. 개인별 사용권·남은 사용량은 별도로 확인해야 하며 한 사람의 구독을 모두가 공유하는 구조가 아닙니다. 한도에 닿으면 기다리고, 추가 크레딧이나 API 결제로 자동 전환하지 않습니다. GitHub Actions·Codespaces 같은 별도 사용량 과금 서비스도 새로 켜지 않습니다.

현재 저장소 안내상 실제 두 사용자 로그인·자료 교환 시험은 미완료입니다. 실제 교육생 정보·사진·개인정보는 개발에 넣지 않습니다. 개발자는 처음에 가상자료 모드로 작업합니다. 비밀키나 service_role 키를 공통 문서·PR·프런트엔드·브라우저에 넣지 않습니다.

## 첫 AI 요청 예시

wngk1149-spec/hwasun-admin-platform에서 내가 승인받은 작업만 진행하세요. README.md와 AGENTS.md, 해당 projects/*/start.md를 먼저 읽으세요. 기준은 codex/admin-foundation이며 현재 기준 SHA는 1cabc7ef2a4b96a76f6657224ba0043de55ad805입니다. main에는 앱이 없으므로 기본 브랜치로 시작하지 마세요. 새 개인 브랜치에서 [작업 목표]를 구현하되 [수정 범위]만 바꾸세요. 먼저 변경 계획을 알려 주세요. Lovable, Business, 종량제 AI API 및 구독 브리지를 사용하지 마세요. 실제 개인정보·비밀값은 사용하지 않고 가상자료로 확인하세요. typecheck, test, build와 관련 e2e 결과를 구분해 보고하세요. 승인 없는 DB 변경, 초대, 권한 부여, main 변경, merge, force push, 배포는 하지 마세요.

## 공식 참고

- https://docs.github.com/en/get-started/learning-about-github/githubs-plans
- https://learn.chatgpt.com/docs/cloud
- https://learn.chatgpt.com/docs/environments/cloud-environments
- https://learn.chatgpt.com/docs/pricing
- 저장소: https://github.com/wngk1149-spec/hwasun-admin-platform

