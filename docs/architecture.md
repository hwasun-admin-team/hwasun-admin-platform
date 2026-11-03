# 구조와 역할 초안

후속 구현: 현재 공용 DB 어댑터/권한 스키마는 [database-connection.md](database-connection.md)를 참조하세요. 아래는 첫 시제품 단계의 설계 기록입니다.

## 기술 결정

빈 저장소의 첫 단계는 Vite + TypeScript 단일 웹앱으로 구성했습니다. 서버 없이 빌드 산출물(dist)을 정적 호스팅할 수 있고, 추가 런타임 프레임워크 없이 타입과 상태 경계를 익힐 수 있습니다. npm 잠금파일과 정확한 개발 의존성 버전을 보존합니다. 사용자 수보다 개인정보·권한·유지보수 요구가 서버 연결 결정을 좌우합니다. 규모 확대 시 화면 렌더링을 컴포넌트로 분리하는 것이 다음 리팩터링입니다.

UI → 모델 검증 → PortalRepository → BrowserRepository 구조입니다. 전체 State 저장은 단일 브라우저 시제품 전용이며 여러 탭에서 마지막 저장이 앞선 변경을 덮어쓸 수 있습니다. 공용 DB에 전체 스냅샷 저장 방식을 그대로 연결하면 안 됩니다. DB 어댑터 도입 시 load와 함께 updateTask(id, patch, expectedRevision), createFeedback(idempotencyKey, input), recordReview(...) 등 개별 명령으로 경계를 확장하고 동시 수정 충돌을 처리합니다.

단계별 진행률은 tasks.phase로 그룹화한 완료 비율입니다. 로드맵 편집, 작업 보드, 책임자 대시보드가 동일 State를 참조합니다. 활동 중/검수 상태에 임의 진행률을 주지 않습니다. 외부 연결 성공 여부는 추정하지 않습니다.

## 참여와 권한 설계(미구현)

| 역할             | 예정 범위                                       | 주의                             |
| ---------------- | ----------------------------------------------- | -------------------------------- |
| 제안·검수 참여자 | 공동제작 안내/작업 읽기, 본인 의견, 재확인      | 실제 교육생 자료 접근 없음       |
| 개발 참여자      | 합의된 개발 작업 및 코드 변경                   | 코드 권한과 업무자료 권한 별도   |
| 통합 담당자      | 작업 배정, 의견 분류, 검증된 미리보기 버전 등록 | 원격 게시 권한은 별도            |
| 기관 업무 사용자 | 향후 허용된 교육·행정 업무                      | 별도 역할 및 기관 범위 검증 필요 |

개발 7명, 검수 약 15명은 합산 인원으로 확정하지 않습니다. 한 사람이 여러 역할을 가질 수 있도록 membership을 설계합니다. 현재 체험 이름 선택은 로그인/권한 검증을 하지 않습니다.

## 공용 저장 스키마 개념 초안(실행 SQL 아님)

| 개체             | 주요 필드 및 관계                                                                                                                               |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| projects         | id UUID PK, name, created_at                                                                                                                    |
| memberships      | project_id FK, user_id(auth 사용자) FK, role; 복합 유일키(project_id,user_id,role)                                                              |
| phases           | id UUID PK, project_id FK, title, sort_order                                                                                                    |
| tasks            | id UUID PK, project_id FK, phase_id FK, title, assignee_id, status enum, blocker, revision, timestamps                                          |
| preview_versions | id UUID PK, project_id FK, page, version, verified_url, commit_sha, published_by, published_at; (project_id,page,version) 유일                  |
| feedback         | id UUID PK, project_id FK, author_id FK, preview_version_id FK, target_id, description(1..1000), kind, status, idempotency_key 유일, timestamps |
| reviews          | id UUID PK, feedback_id FK, reviewer_id FK, preview_version_id FK, result, note, created_at                                                     |
| decisions        | id UUID PK, project_id FK, title, detail, state, decided_by, decided_at                                                                         |
| audit_events     | id UUID PK, project_id FK, actor_id, action, entity_id, created_at; 서버 기록 전용                                                              |

project_id, phase_id, assignee_id 및 조회 필터용 FK 인덱스를 검토합니다. phase/project 소속 불일치를 FK/제약으로 차단합니다. 상태는 허용 집합을 강제하며 사용자 ID와 작성일은 클라이언트 주장을 신뢰하지 않습니다. 삭제보다 이력 보존 정책을 먼저 정합니다. 현재 UI는 최신 재확인 결과만 보관하므로 DB 버전에서는 reviews를 추가형 이력으로 전환합니다.

노출 테이블은 RLS를 켜고 프로젝트 membership 범위에서 읽기/쓰기 권한을 제한합니다. 작성자는 본인 의견만 생성하고 작성자/프로젝트를 변경하지 못하게 하며, 담당자는 허용된 처리 상태만 변경합니다. SELECT/UPDATE 정책과 WITH CHECK를 함께 검증합니다. 사용자가 수정 가능한 user_metadata로 권한을 판정하지 않습니다. anonymous 공개 쓰기는 기본 허용하지 않습니다. 이 설계는 정책 구현/보안감사 완료가 아닙니다.

공식 참고: [RLS](https://supabase.com/docs/guides/database/postgres/row-level-security), [API 키](https://supabase.com/docs/guides/getting-started/api-keys). 브라우저는 publishable 키만 사용하고 secret/service_role 키는 노출하지 않습니다. 실제 SDK/마이그레이션을 도입할 때 최신 문서 및 변경사항을 다시 확인합니다. 이번 작업에서 changelog.md 조회는 웹 도구의 markdown 형식 미지원으로 완료하지 못했으며 Supabase 기능 구현은 하지 않았습니다.
