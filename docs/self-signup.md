# 자가 가입 — 구현과 실제 운영 준비 구분

로그인 옆 ‘계정 만들기’에서 앱 전용 이메일·비밀번호·확인을 입력합니다. 가입 요청을 누를 때만 Supabase signUp이 실행됩니다. 가입을 진행한 같은 브라우저/프로필에서 가장 최근에 받은 확인 메일의 링크를 열어 주세요(PKCE). 재가입·재요청 후에는 이전 확인 링크가 동작하지 않을 수 있습니다. 모바일 메일앱은 가입할 때와 다른 브라우저를 열 수 있으므로, 그런 경우 가장 최근 확인 링크를 가입했던 브라우저에서 열어 주세요. 확인 링크는 다른 사람이나 채팅에 공유하지 마세요. 실제 브라우저 간 동작과 메일 왕복은 아직 검증하지 않았습니다. 이후 로그인하면 회원이 아닌 계정은 ‘참여 승인 대기’로 표시됩니다. 원장 승인과 역할 지정 전 내부 자료 접근은 기존 membership/RLS가 차단합니다. 가입만으로 승인 요청 DB 기록이나 알림이 생성되지는 않으므로 담당자에게 참여 의사를 알려야 합니다.

설치나 GPT 유료구독, GitHub 쓰기권한, Supabase 조직 가입은 필요 없습니다. 앱 계정은 ChatGPT·GitHub·Supabase 관리자 계정과 다릅니다. 비밀번호는 앱에만 입력하세요. 가입 성공 안내는 이메일 도착이나 새 계정 생성을 보장하지 않습니다. 기존 계정의 존재 여부를 드러내지 않는 안내를 사용합니다. 응답 유실 때는 메일함부터 확인하고 재시도합니다. 자동 재발송·초대·비밀번호 재설정은 구현하지 않았습니다.

## 부모가 확인할 원격 설정 (아직 조회·변경하지 않음)

대상은 `gbqmrsyjxdoyusfcjlna`만입니다.

- Email provider 및 신규 가입 허용, Confirm email 활성화. 이메일 확인을 끄지 않습니다.
- Site URL과 Redirect URLs에 정확한 `https://hwasun-admin-review-20261103.parkjuha.chatgpt.site/` 설정을 확인합니다. 앱은 현재 origin의 `/`를 emailRedirectTo로 사용합니다. 운영 wildcard는 피하고 승인된 로컬 시험주소만 별도 허용합니다.
- 확인 메일 템플릿이 공식 ConfirmationURL/redirect 흐름을 보존하는지 확인합니다. PKCE 링크 만료나 다른 브라우저로 연 경우 로그인 재시도만으로 확인이 완료되지 않습니다. 실제 메일 왕복은 별도 승인 후 검사합니다.
- **사용자 지정 SMTP 설정 확인 필요**: 현재 프로젝트가 기본 SMTP인지 확인하지 않았습니다. 공식 문서상 기본 SMTP는 조직 팀 멤버 주소만 허용하고 현재 프로젝트 전체 시간당 2통으로 제한됩니다. 약 7명 개발자/15명 검토자의 외부 이메일 전달은 사용자 지정 SMTP 준비와 실제 검증이 필요합니다. 참여자를 조직에 추가하거나 이메일 확인을 끄는 방식으로 우회하지 않습니다. SMTP 자격증명·비용은 별도 관리자 승인 대상입니다.
- 가입 남용 방지를 위한 서버 rate limit과 비밀번호 정책을 확인합니다. 클라이언트 최소 12자는 서버 정책을 대신하지 않습니다. CAPTCHA를 켜려면 별도 UI 연동이 필요합니다.

현재 Site는 **소유자 비공개**입니다. 다른 참여자는 아직 사이트 자체에 접근할 수 없습니다. 사이트 접근 승인과 앱 membership 승인은 별개이며 이번 변경은 사이트 공개범위를 바꾸지 않습니다.

## 최초 원장 역할 및 참여 승인 설계 (제안만, 미적용)

이메일 문자열이나 user_metadata로 관리자 권한을 부여하지 않습니다. 원장 본인이 가입·이메일 확인 후, 관리자가 Auth 대시보드에서 정확한 UUID와 확인 상태를 읽고 소유자 신원을 별도로 확인한 뒤 역할 부여를 승인받습니다. 지정된 이메일은 신원 확인 참고값일 뿐 자동 권한 규칙이 아닙니다.

초기에는 승인된 운영자가 서버 측 SQL로 한 명씩 membership을 추가하는 방식을 권장합니다. 아래는 **승인 후 검토용 템플릿**이며 migration이 아니고 실행하지 않았습니다. NULL을 실제 승인된 UUID로 대체하지 않으면 중단됩니다. 기존 역할을 덮어쓰지 않습니다.

```sql
begin;
do $$
declare
  approved_user uuid := null; -- 확인·승인한 auth.users.id
  approved_project uuid := null; -- 승인된 portal_projects.id
  approved_role text := 'reviewer'; -- 최초 원장만 별도 승인 후 coordinator
begin
  if approved_user is null or approved_project is null then
    raise exception 'Exact approved UUIDs required';
  end if;
  if approved_role not in ('coordinator','developer','reviewer') then
    raise exception 'Invalid role';
  end if;
  if not exists (select 1 from auth.users where id=approved_user
                 and email_confirmed_at is not null) then
    raise exception 'Confirmed Auth user required';
  end if;
  insert into public.portal_memberships(project_id,user_id,role)
  values(approved_project,approved_user,approved_role);
end $$;
commit;
```

향후 승인 UI는 별도 요청 테이블(본인 요청만 작성/조회, coordinator는 자기 프로젝트 요청만 검토), 승인 감사기록(승인자/대상/역할/시각), 서버 검증 및 트랜잭션을 함께 설계해야 합니다. 클라이언트에 membership INSERT 권한을 열거나 사용자 메타데이터를 읽어 자기승격시키지 않습니다. 승인 서버의 매 요청마다 현재 coordinator membership, 확인된 대상 UUID, 프로젝트 범위와 역할을 검증하고 중복 승인은 충돌 처리해야 합니다. 이 정책 확장·서버 자격증명·UI는 아직 구현/적용하지 않았습니다.

## 검증 경계

가입·중복클릭·입력 불일치·발송 제한·네트워크 실패·재시도·이메일 미확인·승인대기·로그아웃은 HTTP 모의로 검사합니다. 기존 계정전환/다른탭 로그아웃 검사도 유지합니다. 실계정 생성, 확인 메일 전달, 실제 PKCE 왕복과 A/B 공유 시험은 NOT-RUN입니다. 모의시험은 원격 Auth 설정이나 SMTP 동작을 입증하지 않습니다.

공식 참고: [signUp](https://supabase.com/docs/reference/javascript/auth-signup), [Redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls), [SMTP](https://supabase.com/docs/guides/auth/auth-smtp). 2026-11-03 조회. changelog.md는 web의 content-type 미지원 및 실행환경 HTTP 403으로 읽지 못했으며 관련 공식 API 문서를 직접 확인했습니다.

이번 변경의 로컬 결과: typecheck/build 및 자동시험 47개 통과(`npm test` 25, `test:auth-ui` 10, `test:e2e` 10, `test:cloud-ui` 1, `test:production-ui` 1). 실서비스 가입/메일 발송 없이 검사했습니다. 실제 계정 생성·외부 이메일 전달 완료를 뜻하지 않습니다.
