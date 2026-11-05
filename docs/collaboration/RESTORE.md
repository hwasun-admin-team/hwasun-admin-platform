# 구현 백업과 원격 활성화

현재 조직 저장소 연결과 초기 협업 설정의 `develop` 통합은 완료됐습니다. 이 안내는 장애 시 백업을 가져오는 절차와 아직 적용하지 않은 서비스 설정을 설명합니다. 현재 상태는 [설정 적용 상태](SETUP-STATUS.md)를 먼저 확인합니다. 백업을 받거나 로컬 브랜치를 만드는 것만으로 GitHub 보호·Sites 배포 권한이 활성화되지 않습니다.

## 코드 백업 가져오기

`/workspace/artifacts/hwasun-team-collaboration.bundle`은 Git 이력과 구현 브랜치를 담은 백업입니다. 실제 포함 ref와 시점은 `git bundle list-heads`로 확인합니다. node_modules, 빌드 결과, Git 사용자 설정과 인증정보는 포함하지 않습니다. 기존 clone에서 먼저 `git status`로 미커밋 작업이 없는지 확인합니다. 다른 사람의 작업 폴더에서 실행하지 않습니다.

```sh
git bundle verify /받은/경로/hwasun-team-collaboration.bundle
git bundle list-heads /받은/경로/hwasun-team-collaboration.bundle
git fetch /받은/경로/hwasun-team-collaboration.bundle refs/heads/collab/wngk1149-spec/team-collaboration-guards:refs/heads/collab/wngk1149-spec/team-collaboration-guards
git switch collab/wngk1149-spec/team-collaboration-guards
npm ci
npm run test:team
```

이미 같은 이름의 로컬 브랜치가 다른 이력을 가리키면 덮어쓰지 말고 별도 이름으로 가져와 비교합니다. 백업 bundle 자체로 새 clone을 만들 수도 있지만, 그 경우 origin은 파일 경로이므로 GitHub 원격 주소를 직접 확인·설정해야 합니다.

백업의 초기 구현 브랜치보다 최신 `develop`에 후속 역할 문서와 변경이 있을 수 있습니다. 정상 연결 상태에서는 원격의 최신 `develop`에서 새 작업을 시작합니다. 백업의 과거 ref로 현재 공유 브랜치를 되돌리거나 강제 push하지 않습니다.

## GitHub 연결 확인과 새 작업 시작

1. 현재 `origin`이 `https://github.com/hwasun-admin-team/hwasun-admin-platform.git`인지 확인하고 정상 fetch합니다. 접근이 실패하면 본인 계정의 권한과 공식 App의 조직·저장소 허용 범위를 확인합니다. 이전 오류를 이유로 존재하는 브랜치를 재생성하지 않습니다.
2. `develop`, `release/production`과 개인 시작 브랜치는 이미 원격에 있습니다. 최신 ref와 [설정 적용 상태](SETUP-STATUS.md)를 대조하고 기존 `main`과 개발 이력을 보존합니다.
3. 각자의 Cloud 환경 시작 브랜치를 `develop`으로 선택합니다. GitHub 기본 브랜치는 변경됐지만 과거 Cloud 환경에 저장된 `main`은 자동 변경됐다고 가정하지 않습니다.
4. 각 clone에서 `npm run team:hooks -- <GitHub계정>`을 실행합니다. 새 작업은 `npm run team:worktree -- <GitHub계정> <새-작업명>`으로 만듭니다. 이미 준비된 `start` 브랜치와 같은 이름으로 다시 만들지 않습니다.
5. 개인 브랜치에서 정상 push하고 `develop` 대상 PR을 만듭니다. `collaboration-check`와 다른 동업자의 검토를 거쳐 통합합니다. 상세 역할과 다섯 단계는 [다음 작업 안내](NEXT-WORK.md)를 따릅니다.

## 서버 보호 정책

비공개 저장소의 현재 요금제에서는 ruleset이 지원되지 않는다고 GitHub가 응답했습니다. 요금제 변경이나 저장소 공개 전환은 실행하지 않았습니다. 지원되는 요금제와 본인 관리 인증이 준비된 후 정책 내용을 읽고 적용합니다.

```sh
gh api --method POST repos/hwasun-admin-team/hwasun-admin-platform/rulesets --input config/github-team-ruleset.json
gh api repos/hwasun-admin-team/hwasun-admin-platform/rulesets
```

동일 이름의 정책이 이미 있으면 중복 생성하지 않고 기존 정책을 조회해 비교합니다. 준비한 정책은 공유 브랜치에 PR·다른 사람의 승인 1개·CODEOWNERS 검토·최신 기준 검사·미해결 대화 해소를 요구하고, 강제 갱신·삭제를 막으며 관리자도 예외로 두지 않습니다. 적용 후 실제 필수 검사 이름과 규칙의 강제 여부를 확인합니다. Actions 사용량·요금 설정을 임의로 바꾸지 않습니다.

## 동업자의 서비스 권한

대상 GitHub 조직은 `hwasun-admin-team`, 저장소는 `hwasun-admin-team/hwasun-admin-platform`입니다. 두 동업자의 조직 Owner 초대 수락과 활성 역할은 각각 확인합니다. 기존 clone의 origin을 조직 주소로 갱신하고 Codex/GitHub App이 이 조직 저장소를 허용하는지도 확인합니다. 조직 Owner 지정과 비공개 서버 브랜치 보호 지원 여부는 별개입니다.

Sites는 두 이메일을 외부 방문자로 등록했습니다. 두 사람에게 편집·배포 역할을 주려면 실제 같은 workspace 구성원으로 등록하고 확인된 account user ID로 editor를 추가해야 합니다. 외부 방문자의 grant ID를 account user ID로 위장하지 않습니다.

앱의 최대 프로젝트 역할은 `coordinator`이며 사용자는 두 동업자의 권한 확대를 승인했습니다. 실제 본인 가입·이메일 확인이 끝난 뒤 대상 Auth UUID와 프로젝트 UUID를 확인하고 해당 역할을 부여·검증해야 합니다. 마지막 조회에서 두 이메일 모두 부여 조건을 충족하지 못해 역할을 적용하지 않았습니다. Supabase 조직 관리 권한과 앱의 프로젝트 역할도 서로 별개입니다.
