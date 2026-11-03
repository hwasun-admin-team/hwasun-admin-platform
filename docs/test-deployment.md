# 배포 현황과 원본 관리 — 2026-11-03

## 확인된 최종 게시

부모 작업 환경이 공식 helper로 게시하고 native `succeeded`를 확인했습니다. 이 작업 환경이 직접 게시하거나 실제 사용자 로그인을 시험한 것은 아닙니다.

- URL: https://hwasun-admin-review-20261103.parkjuha.chatgpt.site
- Site: `appgprj_6ae94f0251048191b9645ccf5f5eca2d`
- GitHub 원본: `0989e5d44d2365adf12a1214916b89194aacf565`
- Sites source mirror: `c03f6b6bc4576e2db612ce4574750bfd4620fe94`
- 배포: `appgdep_6ae95d45d6608191a3a27e90b2db50b1`
- version_id: `appgprj_6ae94f0251048191b9645ccf5f5eca2d~appgver_78e673712f948191a838d389ab77da57`
- 접근: **소유자 비공개 유지**. 주소가 있어도 다른 참여자는 아직 접근하지 못합니다.

GitHub가 원본이며 별도 Sites 저장소의 SHA는 동일하지 않습니다. 부모가 원본 파일을 동기화·검증한 뒤 위 mirror로 게시했습니다. 이후 문서/시험 커밋의 push는 새 배포를 뜻하지 않습니다. 새 게시·인증 발급은 부모 승인 후 진행합니다.

## 현재 설정과 미검증

사용자가 Supabase Site URL을 위 실제 주소로 저장했다고 확인했습니다. 이 작업에서 원격 설정을 직접 조회한 것은 아닙니다. Redirect URLs와 사용자 지정 SMTP 설정은 아직 확인/변경하지 않았습니다. 실제 Auth 사용자와 membership은 없으며 실제 가입·이메일 전달·PKCE 왕복·A/B 공유는 NOT-RUN입니다.

노출된 접근 우회 토큰 회전도 승인 대기입니다. 이 작업은 토큰을 조회·사용·회전하지 않습니다. 새 토큰이 이전 토큰을 즉시 무효화한다고 가정하지 않습니다.

## 유지하는 경계

GitHub 브랜치: [codex/admin-foundation](https://github.com/wngk1149-spec/hwasun-admin-platform/tree/codex/admin-foundation). main은 `9a3da471ea25dd3119d5389c61c3352b08cfde44`를 유지합니다. 함께배움 사이트/DB, 유료 설정은 변경하지 않습니다.

production은 공용 DB 모드이며 설정 누락 시 쓰기를 차단합니다. 로그인/회원 자료는 Supabase와 RLS가 제한합니다. 로컬 역할 체험은 개발 demo에서만 제공합니다. 실제 교육생 정보는 사용하지 않습니다.

## 과거 기록

처음에는 토큰 포함 인증의 사용 승인이 없어 배포하지 않았고, 이 환경에는 공식 helper도 없었습니다. 이후 사용자가 공식 숨김 stdin 전달을 승인하여 **부모 환경에서** 게시했습니다. 초기 ‘미게시/배포 차단’ 문구는 현재 상태가 아닙니다. 최신 실행 결과는 [검사 기록](verification.md), 실제 사용자 시험표는 [두 사용자 안내](two-user-check.md)를 봅니다.
