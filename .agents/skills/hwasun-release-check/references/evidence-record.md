# 배포 근거의 판정 입력

확인한 사실만 JSON으로 만들어 `node .agents/skills/hwasun-release-check/scripts/summarize-evidence.mjs < 증거기록.json`을 실행한다. 로컬 변환만 하며 별도 설치나 네트워크가 필요 없다. 사이트나 커밋이 무엇인지 추측해 빈칸을 채우지 않는다. 토큰·계정 정보·실자료를 넣지 않는다.

- `github`: 직접 확인한 전체 `sha`, `tree`.
- `sites`: `siteId`, 저장판 번호 `version`, `versionId`, Sites 미러 `sha`, 실제 게시의 `deploymentId`, 게시 결과가 가리키는 `publishedVersionId`, 상태 `status`.
- `sourceLink`: 근거 검사까지 끝났을 때만 `githubSha`, `sitesSha`, `sourceTree`, `method`를 입력한다. 방식은 `verified_tree`(양쪽 트리 직접 대조), `validated_release_record`(검증된 배포 기록에 양쪽 소스가 연결됨) 중 하나다. 이 판정기는 입력의 진위를 보증하지 않는다.
- `checks`: 대상 소스를 확인한 전체 검사의 `overall`, 실제 검사한 `testedSha`, 같은 SHA에서 별도로 확인한 집중 검사 `focused`. 상태는 passed, failed, cancelled, not_run 또는 미기재. 다른 소스의 검사와 구분한다.
- `previous`: 직전 성공 후보의 `siteId`, `version`, `versionId`, `publishedVersionId`, `status`. 같은 사이트의 이전 저장판여야 한다.

- 출력의 `githubTests`, `savedSourceTests`, `publishedSourceTests`는 서로 다른 근거다. 실제 검사 SHA가 Sites로 직접 일치하거나 검증된 GitHub 연결이 있을 때만 Sites 후보 검사로 표시한다. 같은 저장판의 게시 성공 영수증이 있어야 `publishedVersion`과 게시한 소스의 검사 결과를 채운다. 연결 안 된 GitHub 검사 통과는 운영판 검증으로 읽지 않는다.

리포트 값 `unverified`는 근거 미확인이다. `conflict`는 입력 근거끼리 맞지 않음을 뜻한다. 둘 다 판정 후 새 게시를 하라는 신호가 아니다.
