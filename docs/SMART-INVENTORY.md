# 스마트 구매·물품: 설계, 사용법과 배포

실물 확인 날짜·QR/바코드 라벨 추가와 교체·스캔 간단추가는 [현장 물품 사용 안내](INVENTORY-FIELD-OPERATIONS.md), 다이소·유니클로와 GS1 공개 자료의 적용 근거는 [조사 보고서](inventory-retail-practices.md)를 함께 봅니다.

**기관운영 → 물품관리**(`?view=operations-inventory`)의 작업 홈에서 **재고대장(현황)** 탭을 엽니다. 관·항·목을 눌러 접거나 펼치고 물품명을 눌러 상세 정보를 확인합니다. 기존 단일 분류명은 목에 표시합니다. 물품 수정에서 관·항·목을 지정하거나 입고 구분에 `관 > 항 > 목`을 입력하면 같은 경로로 묶입니다. 새 재고 서버나 별도 사이트를 만들지 않고 기존 로그인·프로젝트·업무 권한과 공동 원장을 사용합니다.

이 문서는 구현과 재현 절차입니다. 원격 마이그레이션 적용·실제 계정 시험·Sites 게시 완료 여부는 해당 변경의 최종 PR과 배포 기록에서 별도로 확인합니다. 출결 스캔이나 교육생 로그인 QR은 이 기능의 범위가 아닙니다.

## 발주부터 불출까지

교육팀과 행정팀이 함께 처리하는 구매는 **발주 관리 → 발주 상세 → 캘린더 구매 업무**에서 기존 구입신청서를 띠 업무에 연결한다. 배송 전에는 해당 업무의 영수증 또는 거래명세서를 등록하고, 수령한 수량은 실물 검수 후 입고 처리한다. 교육팀이 검수사진과 지출 증빙을 모아 인계하면 행정 담당자가 **통합 업무분장 → 공유 업무 보관함 → 행정팀 구매 확인**에서 파일철을 내려받고 보완 또는 완료를 기록한다. [구매 단계별 업무 흐름](staff-duty-calendar-direction.md#교육팀-구매에서-행정팀-지출-검토까지)

물품 업무 탭에서 필요한 작업을 엽니다. 현장 구매처럼 사전 발주가 없는 경우에는 **증빙 등록**부터 시작합니다.

| 단계 | 담당자가 하는 일 | 원장에서 확인할 결과 |
| --- | --- | --- |
| 재고대장(현황) | 품절·잔량 부족·위치 미지정 지표를 눌러 물품 목록 확인 | 보충할 물품과 보관 위치 |
| 발주 | 물품과 거래처·발주 수량·발주일을 입력하고, 필요하면 납품 예정일을 지정. 상세에서 발주서를 복사해 거래처에 전달 | 발주 수량과 미입고 잔량. 실제 수령 전까지 현재 재고는 그대로 유지 |
| 증빙 등록·입고 | 발주의 **입고 검수**에서 실수령량을 입력합니다. **증빙 파일로 검수**를 열면 거래처와 발주·누적 입고·잔량을 확인할 수 있습니다. 품목과 실수령량을 대조한 뒤 **이 발주 연결**을 누릅니다. 재고 반영은 마지막 **입고 확정**에서 진행합니다. | 수령한 수량만 입고. 부분 입고 후에는 남은 수량으로 다음 납품을 검수 |
| 재고 인쇄(라벨링) | 입고 물품의 연번과 위치를 확인하고 출력할 물품 선택 | 스피드랙 요약표와 제품 부착용 QR PDF. A4 한 면당 최대 10종 |
| QR 배부·최근 입출고 | 물품 QR을 읽고 수량을 확인한 뒤 수령인 QR을 읽거나 명부에서 수령인을 선택. 최근 입출고에서 전표를 열어 수량과 처리 내역 확인 | 배부 수량만큼 재고 차감. 취소·정정 시 원래 전표와 처리 결과 확인 |

예를 들어 **커피믹스 280개입**의 시작 재고가 0팩이고 10팩을 발주했다면, 6팩 수령 후 재고는 6팩이고 미입고는 4팩입니다. 2팩을 배부하면 재고는 4팩, 미입고는 여전히 4팩입니다. 포장당 280개입은 물품명에 유지하고 담당자는 구매·배부한 팩 수를 입력합니다.

한 물품의 진행 중 발주는 한 건씩 관리합니다. 첫 입고 검수를 확정하기 전에는 발주 상세에서 수량·거래처·납품 예정일 등을 수정할 수 있습니다. 거래처가 일부만 납품하고 나머지를 공급할 수 없으면 발주 상세에서 **미입고 잔량 종결**을 선택하고 사유를 입력합니다. 원래 발주량·종결 당시 실수령량·사유가 남아 같은 물품의 다음 발주를 시작할 수 있습니다.

여러 담당자가 동시에 검수할 때 공동 원장은 연결된 입고·정정 수량을 다시 대조합니다. 발주한 포장과 현재 물품의 규격이나 단위가 달라지면 검수창에서 두 조건을 확인할 수 있습니다. 저장 응답이 끊기면 **같은 요청 결과 다시 확인**을 눌러 결과를 확인하세요. 첫 수령 준비 단계에서 끊긴 경우 실수령 입력값을 확인하고 입고 확정을 마칩니다.

발주 선택과 부분 입고 절차를 설계할 때 참고한 ECOUNT 공개 자료입니다. [초급 재고 실습교재](https://download.ecounterp.com/doc_Ecount_beginner_Inventory.pdf) · [부분 입고 안내](https://www.ecount.com/kr/ecount/service/faq-view?page=415&record_sid=7WCJERN7PU71GN1) · [중급 재고 교육의 발주·구매 구간](https://www.youtube.com/watch?v=eamhZNGD_4M&t=6712s)

### 재고와 입출고 전표 대조

- **재고대장(현황)**에서 부족한 물품, 보관 위치, 검색어와 정렬을 선택한 뒤 재고 CSV를 받습니다. 현재 재고·최소 재고·부족분을 물품의 단위로 대조할 수 있습니다.
- 물품을 펼쳐 **이 물품 입출고 이력**을 열면 이름이 같은 물품도 고유한 물품 ID로 구별합니다. 여러 물품이 한 전표에 있어도 이 조건으로 받은 CSV에는 선택한 물품의 행만 들어갑니다.
- 재고대장(현황)의 **입출고 추이**를 열면 한국 날짜와 전표 처리일 기준으로 최근 14일을 확인할 수 있습니다. 여러 물품을 함께 받은 입고 전표는 한 건입니다. 취소한 전표는 제외하며 반납과 재고 정정은 별도로 셉니다. 날짜를 선택하면 그날의 확정 전표를 확인할 수 있습니다.
- **최근 입출고**에서 기간·유형·검색 조건을 조합해 전표를 찾고, 해당 결과 전체를 품목별 CSV로 받습니다. 수령인 이름은 현재 계정의 열람 범위를 따릅니다.

현재 결과를 내보내는 방식과 날짜별 입출고 추이는 LOT-IMS의 재고·이력 화면과 리포트를 참고해 교육원 원장에 맞게 구현했습니다. [참고한 화면 코드](https://github.com/hljihun98/Inventory_Management_System/blob/52679899785ba599c3ab7c61ce151675e71c61f1/js/app-core.js) · [참고한 리포트 코드](https://github.com/hljihun98/Inventory_Management_System/blob/52679899785ba599c3ab7c61ce151675e71c61f1/Code.gs)

## 1. 데이터베이스 테이블 설계와 SQL

### 기존 원장을 확장하는 이유

물품 마스터·입고·배부를 별도 DB에 복제하면 기존 반납·수량 계산과 이중 원장이 생깁니다. 기존 [운영 원장 마이그레이션](../supabase/migrations/20261111090835_operations_ledger.sql)의 `portal_operations_records`를 계속 사용합니다. 실제 적용할 SQL 전체는 [20261112074037_smart_inventory.sql](../supabase/migrations/20261112074037_smart_inventory.sql)와 [취소 기록 동결·인덱스 보강](../supabase/migrations/20261112080846_smart_inventory_void_freeze.sql)이며, 아래 발췌만 따로 실행하지 않습니다.

| 저장 대상 | 실제 구조 | 주요 내용 |
| --- | --- | --- |
| 물품 마스터 | `portal_operations_records`, `entity='item'` | 불변 `id`, 품명·규격·단위, 소모품/대여품, 위치, 최소 재고, 활성 상태 |
| 입고 원장 | 같은 테이블, `entity='purchase'` | 취득일, 거래처, 증빙 종류·보호자료 ID, 품목별 수량·원래 단가 |
| 배부·반납·정정 | 같은 테이블, `entity='movement'` | 처리일, 물품 ID, 수령인 ID, `issue`/`return`/`adjust`, 수량, 사유 |
| 수령인 명부 | 기존 `entity='learner'`와 기존 삭제/복구 원장 | 활성 교육생의 불변 ID를 참조하며 이름으로 새 사람을 만들거나 병합하지 않음 |
| 수령인 QR 발급 | `portal_inventory_recipient_qr` | 프로젝트·교육생별 무작위 토큰, 발급 버전, 활성 여부, 처리 계정·시각 |
| 중복 처리 방지 | `portal_inventory_requests` | 요청 UUID, 프로젝트·계정, 정확한 원래 명령, 확정 응답 |
| 감사 이력 | `portal_inventory_audit` | 변경 전후 자료, 요청 ID, 버전, 사유, 처리 계정·시각; 추가형 기록 |
| 재고 원장 버전 | `portal_inventory_revisions` | 프로젝트별 변경 번호와 변경 시각을 기록해 저장 시 버전을 대조 |

기존 원장의 공통 키는 `(project_id, entity, id)`이며 `data jsonb`, `revision`, `updated_at`, `updated_by`를 보존합니다. 스마트 재고는 다음 컬럼을 추가하고 기존 JSON 계약은 유지합니다.

```sql
alter table public.portal_operations_records
 add column inventory_category text not null default ''
   check(length(inventory_category)<=80),
 add column inventory_voided boolean not null default false
   check(not inventory_voided or entity in ('purchase','movement')),
 add column inventory_price_known jsonb not null default '[]'::jsonb
   check(jsonb_typeof(inventory_price_known)='array');
```

수령인 QR과 요청·감사·변경 알림의 핵심 DDL은 다음과 같습니다. 인덱스·트리거·GRANT·RLS·RPC는 반드시 위 실제 마이그레이션 전체와 함께 적용합니다.

```sql
create table public.portal_inventory_recipient_qr (
 project_id uuid not null,
 learner_id uuid not null,
 entity text not null default 'learner' check(entity='learner'),
 token uuid not null,
 revision integer not null check(revision between 1 and 1000000),
 active boolean not null,
 updated_by uuid not null references auth.users(id),
 updated_at timestamptz not null default statement_timestamp(),
 primary key(project_id,learner_id),
 unique(project_id,token),
 foreign key(project_id,entity,learner_id)
   references public.portal_operations_records(project_id,entity,id)
);

create table public.portal_inventory_requests (
 id uuid primary key,
 project_id uuid not null references public.portal_projects(id),
 actor_id uuid not null references auth.users(id),
 command jsonb not null,
 receipt jsonb not null,
 created_at timestamptz not null default statement_timestamp()
);

create table public.portal_inventory_audit (
 project_id uuid not null references public.portal_projects(id),
 request_id uuid not null references public.portal_inventory_requests(id)
   deferrable initially deferred,
 entity text not null check(entity in ('item','purchase','movement','recipient')),
 id uuid not null,
 revision integer not null,
 action text not null,
 reason text not null,
 before_data jsonb,
 after_data jsonb not null,
 actor_id uuid not null references auth.users(id),
 created_at timestamptz not null default statement_timestamp(),
 primary key(project_id,request_id,entity,id,revision)
);

create table public.portal_inventory_revisions (
 project_id uuid primary key references public.portal_projects(id),
 revision bigint not null default 1
   check(revision between 1 and 9007199254740991),
 updated_at timestamptz not null default statement_timestamp()
);
```

### 권한·동시 처리·취소 기준

모든 신규 테이블은 RLS를 켭니다. 브라우저는 재고 테이블에 직접 쓰지 않고 `portal_inventory_read_v1`, `portal_inventory_command_v1`, `portal_inventory_resolve_v1` RPC를 호출합니다. 공개 RPC는 `SECURITY INVOKER`이며 내부 실행은 기존 `NOLOGIN`·`NOBYPASSRLS` 역할인 `portal_foundation_executor`와 최소 실행 권한을 사용합니다. `search_path`를 고정하고 원시 요청·감사·QR 테이블의 직접 접근은 제한합니다.

서버는 현재 Auth 계정, 확인된 계정 상태, 프로젝트 참여와 `inventory.read/write`를 다시 확인합니다. 수령인 QR 발급·조회·배부에는 `inventory.write`와 `learners.read`도 필요합니다. 역할 카드·브라우저 저장값·QR 소지는 업무 권한을 부여하지 않습니다. 수령인 연락처·보호자·비고·교육과정·배정은 스마트 재고 조회에 싣지 않습니다.

기존 [업무 권한 마이그레이션](../supabase/migrations/20261112011042_account_access.sql)의 `access_lock`을 공유합니다. 조회는 프로젝트 공유 잠금, 쓰기는 트랜잭션 배타 잠금을 얻고 회원·권한 행도 잠급니다. 기존 원장 명령과 스마트 재고 명령이 같은 재고 검증을 사용하므로 동시에 마지막 재고를 배부하거나 권한 회수와 경합해도 서버 검증을 거칩니다. `expectedRevision`은 읽은 버전과 다른 수정·취소를 거부합니다.

현재 재고는 **취소되지 않은 입고 수량 − 배부 수량 + 반납 수량 + 부호 있는 재고 정정 수량**입니다. 대여품은 수령인별 미반납 수량도 검사합니다. 음수 재고, 초과 반납, 중복 취소, 취소된 건의 정정은 거부됩니다. 입고 건 전체를 취소했을 때 이미 배부한 재고가 부족해지는 경우에도 취소 전체가 실패합니다.

취소는 행 삭제가 아니라 `inventory_voided=true`와 버전 증가입니다. 원래 입출고 본문과 취소 상태가 이력에 남고 감사 기록에는 전후 값·계정·시각·사유가 추가됩니다. 수량 정정도 같은 기록의 버전을 올리고 변경 전 값을 감사 원장에 보존합니다. 취소 이후에는 해당 입출고를 다시 수정하지 않습니다.

미확인 단가는 명령에서 `null`입니다. 기존 숫자형 원장 호환 저장값과 별도로 `inventory_price_known`에 미확인을 보존하므로 0원으로 표시·합산하지 않습니다. 같은 물품의 서로 다른 실제 단가 행도 합치지 않습니다. 미확인 날짜는 검수에서 빈칸으로 남기고 확인 전 입고를 막습니다.

## 2. 화면 구성과 PC·모바일 사용자 흐름

### 기존 행정망에 연결한 구조

이 저장소는 Vite·TypeScript 기반 행정망입니다. 기존 화면·로그인·프로젝트 경계를 유지하며 구매·물품 부분만 React 화면으로 연결했습니다. Next.js로 전체 사이트를 옮기지 않고도 반응형 폼과 모바일 단계 상태를 관리하는 선택입니다. [화면 구현](../src/smart-inventory-workspace.tsx), [메인 연결](../src/main.ts), [스타일](../src/operations-inventory.css)을 함께 봅니다.

```mermaid
flowchart LR
  Shell[기존 Vite 행정망<br/>로그인·프로젝트·업무 권한] --> UI[구매·물품 React 화면]
  UI --> OCR[브라우저 OCR·PDF 문자 추출]
  UI --> Camera[브라우저 카메라·ZXing]
  UI --> PDF[한글 A4 PDF 생성]
  UI --> Control[재고 컨트롤러<br/>단일 요청·미확인 결과 재조회]
  Control --> Repo[Supabase 저장소 어댑터]
  Repo --> RPC[기존 프로젝트의 재고 RPC]
  RPC --> Ledger[기존 운영 원장·감사·QR]
  Ledger --> Counter[프로젝트 변경 번호]
  Counter --> Repo
```

PC와 모바일은 같은 업무 탭을 사용합니다. 작업 홈에서 최근 입고와 출고, 사무용품·소모품의 부족 재고와 소비기한을 확인합니다. 최근 변화에서 전표를 누르면 해당 원본 전표가 열립니다. 전체 재고 수량과 분류·위치는 재고대장(현황)에서 조회합니다. 조회 실패나 권한 확인 실패를 재고 0건으로 표시하지 않습니다.

| 탭 | PC 사용 | 모바일 사용 |
| --- | --- | --- |
| 재고대장(현황) | 지출분류별·용도분류별·보관 위치별·전체 목록, 간단입고 물품 조회, 가격·날짜·수량 정렬, 개별 물품 정보와 금액 수정 | 분류 접기·펼치기와 물품 검색, 물품명과 금액을 눌러 수정 |
| 재고 인쇄(라벨링) | 품명·규격·위치 검색, 구분 필터, 가나다/상태/수정일 정렬, 물품 등록·수정, 선택 라벨 출력 | 품목명을 눌러 선택하고, 출력 대상 확인에서 PDF 받기 |
| 재고 등록 | 증빙 자동 판독, 셀별 원본 대조, 기존 물품 연결, 검수 확인 후 입고 | 사진에서 필요한 글자를 선택해 검수표에 반영 |
| QR 배부 | 수령인 이름 검색·명부 선택, QR 발급·재발급·회수·PDF, 스캔·직접 입력 | 물품 확인 → 수량 → 수령인 확인 → 배부 결과 |
| 최근 입출고 | 입고·배부·반납·정정·취소 상태, 수량 수정, 전체 취소·원복, 감사 이력 | 방금 처리한 배부 취소와 현장 수량 정정 |
| 재고 검수 | 연간·학기·분기·수시 실물 확인과 수량 실사, 위치별 차이 대조 | 선반에서 스캔하고 실물·수량 진척을 따로 확인 |

### 재고 분류와 위치 이동

재고 쓰기 권한이 있으면 **조회**와 **수정**에서 사용 중인 물품의 이름을 눌러 같은 정보표를 엽니다. 맨 위에서 물품명을 고치고, 아래 정보표에서 규격, 단위, 최소 재고, 메모를 입력하거나 관·항·목, 용도분류, 보관 위치, 종류를 선택합니다. 흰 바탕에 테두리가 있는 칸이 편집 대상입니다. **변경 저장**을 누른 뒤 **저장하시겠습니까?** 창에서 변경 전후를 확인하고 **저장**을 눌러야 반영됩니다. 입력 중 Enter나 다른 칸으로 이동하는 동작은 저장하지 않습니다. 확인창의 **취소**나 Esc는 입력 상태를 유지합니다. 정보표의 **취소**는 수정한 값을 되돌립니다. 그 아래 **재고 및 입출고 기록**에서 수량과 이력을 조회합니다. 물품 정보와 용도분류를 함께 바꾸면 순서대로 저장합니다. 중간에 원장이 바뀌면 최신 정보에서 용도분류 적용 여부를 확인하세요.

목록의 **금액**이나 정보표의 **재고 금액**을 누르면 표시 금액의 기준이 되는 입고 전표와 행이 열립니다. **최근 입고 단가**를 누르면 단가가 비어 있는 경우에도 가장 최근의 유효한 입고 행이 열립니다. 물품 정보를 편집 중이면 먼저 저장하거나 취소하세요. 재고 금액은 현재 수량과 입고 단가의 곱입니다. 수량으로 나누어떨어지는 금액이나 정수 단가를 입력하고 전표 금액과 사유를 확인한 뒤 **단가 정정 저장**을 누릅니다. 확인창에서 전표와 변경 전후 금액을 확인하고 **저장**을 누릅니다. 수량이 0이면 단가만 입력합니다. 정정 내역은 입출고 이력에 남습니다.

**재고대장(현황)**의 **지출분류별**은 관·항·목을 보여줍니다. **용도분류별**은 담당자가 정한 물품군을 보여줍니다. 예를 들어 포도·사슴·고양이 도안은 각각의 품명과 재고를 유지하면서 **보석십자수**라는 용도 아래에 함께 표시할 수 있습니다. 용도를 지정하지 않은 물품은 **기타(용도지정없음)**에서 찾습니다. **수정**에서 용도를 만들고 해당 물품을 선택해 지정합니다.

간단입고에서 새로 만든 물품에는 **간단** 표시가 붙습니다. 간단입고 물품만 모아 볼 수 있고, 보관 위치와 지출·용도 분류에서도 같은 물품을 찾을 수 있습니다. **수정**에서 **정식 등록**을 선택하고 확정하면 표시가 사라집니다. 기존 코드와 수량, 입출고 이력은 이어집니다. 이미 정식등록한 물품을 간단입고로 보충해도 등록 상태는 유지됩니다.

**보관 위치별**에서는 같은 장소에 있는 물품을 묶어 봅니다. 품목은 30종씩, 분류·위치는 12개씩 표시합니다. 이름·코드·규격·위치를 조합해 검색하고 여러 페이지에서 고른 물품을 인쇄 목록으로 보낼 수 있습니다. CSV는 현재 검색에 맞는 전체 결과를 담습니다. 보관 위치가 비어 있는 물품은 **기타 위치**에서 찾습니다. 분류 체계나 여러 물품의 위치를 함께 변경하려면 **수정** 탭을 엽니다. 관을 만든 뒤 그 아래에 항과 목을 추가할 수 있습니다. 분류 제목을 더블클릭하거나 이름 변경 기능을 열면 해당 분류에 속한 하위 물품에 새 이름이 반영됩니다.

Ctrl을 누른 채 물품을 클릭해 여러 건을 선택합니다. Mac에서는 ⌘를, 휴대전화에서는 선택 체크박스를 사용합니다. 선택한 물품을 분류·위치 제목으로 끌어 놓거나, 목적지를 선택한 뒤 이동 버튼을 누릅니다. 다른 사용자가 원장을 변경했을 때는 최신 목록에서 대상을 다시 확인합니다.

### 영수증 원본에서 검수표의 한 칸 고치기

사진이나 PDF를 올리고 **증빙 등록 → 영역 선택**을 엽니다. 품명·규격·수량·단가·금액이 있는 표의 바깥 테두리를 먼저 지정합니다. PDF는 쪽마다 범위를 따로 정합니다. 한 쪽 전체를 읽으려면 전체 쪽을 품목표로 쓰는 버튼을 누릅니다.

**1번 물품명**처럼 행을 고르거나 검수표에서 셀의 **스캔**을 누릅니다. 밑줄 방식은 글자 바로 아래를 좌우로 긋습니다. 화면에 표시된 띠가 실제 판독 범위입니다. 네모 선택에서는 상자 테두리를 끌고 모서리로 크기를 맞춥니다. 품명 줄 아래의 코드나 옆 칸의 가격이 들어가면 읽기 전에 범위를 좁힙니다.

**선택 영역 글자 읽기**를 누르면 문서의 임시표에 판독값이 남습니다. 다른 행이나 문서를 확인하고 돌아와 수정할 수 있습니다. 원본과 대조한 뒤 **표에 반영**하면 해당 검수 셀이 바뀝니다. 하나의 영역에 여러 줄이 들어 있다면 표 전체를 읽어 **선택 영역 원문 표**에서 열과 행을 고른 뒤 검수표에 추가하거나 교체합니다. 원문 표는 CSV로 내려받아 스프레드시트에서 열 수 있습니다. 임시표는 현재 창에서 유지되며 새로고침하거나 창을 닫으면 사라집니다. 실제 재고는 입고 확정 후 변경됩니다.

한 사진에 전표와 사본이 같이 찍혔다면 품목 영역을 전표 한 장에 맞춥니다. 품명 아래에 상품코드와 수량·단가·금액이 인쇄된 영수증은 두 줄 모두 포함합니다. 검수표에서 품목 금액의 합을 원문 할인·결제 합계와 대조합니다.

품명과 코드가 두 줄로 나뉜 영수증에서 매장 코드는 검수표의 ‘매장 상품코드’로 확인합니다. 품명에는 포장 규격을 남기고, 수량에는 실제 산 포장 수를 기록합니다. 코드만 읽혔거나 수량과 단가의 순서를 확정하기 어려우면 검수표에서 표시한 칸의 원문을 확인합니다.

같은 거래처에서 반복 구매하는 물품은 행 상세에서 원장 물품을 연결하고 거래처 코드를 기억하도록 선택할 수 있습니다. 입고 저장이 확인된 뒤부터 같은 계정·기관·브라우저에서 해당 코드와 규격이 다시 나오면 연결 후보를 표시합니다. 담당자가 후보의 물품명과 보관 위치를 보고 연결합니다. 여러 물품에 쓰인 코드나 짧은 공통 코드는 이 추천에서 제외합니다.

**포장 물품 입고 예시**

커피믹스 280개입을 한 포장에 52,600원씩 세 포장 구입했다면 다음처럼 확인합니다.

| 단계 | 확인할 값 |
|---|---|
| 증빙 검수 | 물품명 **커피믹스 280개입**, 구매 수량 **3**, 단가 **52,600원**, 금액 **157,800원** |
| 입고 등록 | 같은 포장 규격과 보관 위치의 기존 재고에 **3개**를 더합니다. 처음 들여온 규격은 새 물품으로 등록합니다. |
| 재고 인쇄(라벨링) | 재고 목록과 스피드랙·제품 부착용 PDF에서 **커피믹스 280개입**으로 찾을 수 있습니다. |

**최근 입출고 → 대여품 미반납 조회**에서 수령인 또는 물품명을 검색합니다. 대여한 수량에서 이미 반납한 수량을 뺀 잔량이 표시됩니다. **반납 등록**을 누르면 해당 수령인과 품목이 선택되고, 실제 돌려받은 수량을 입력할 수 있습니다. 수령인 열람 권한이 있어야 이 목록을 열 수 있습니다.

**재고 등록**, **재고 인쇄(라벨링)**, **재고 검수**은 연번, 물품명, 규격, 수량, 단가, 금액을 같은 순서로 표시합니다. 고유번호, 보관 위치, 구분은 상세 열을 펼쳐 봅니다. 신규 물품 연번은 입고 확정 시 부여하며, 기존 물품에 연결하면 기존 연번을 사용합니다. 입고 후 재고 인쇄(라벨링)에서 해당 물품을 선택한 상태로 요약표와 부착용 PDF를 받을 수 있습니다.

### 실사와 추가 주문

**재고 검수**에서 연간 총검수, 학기·분기 점검 또는 수시 점검을 선택합니다. QR·바코드를 연속으로 읽으면 각 물품의 실물 확인이 기록됩니다. 위치가 달라졌거나 수량을 직접 세려면 ‘스캔 후 위치·수량 확인’을 켜고, 장부와 다른 값에는 사유를 적습니다. 장부 수량이 0인 물품은 실사 수량을 확인해야 합니다. 관리자는 물품별로 수동 승인할 수 있습니다. 실물 확인과 수량 실사 진척을 각각 표시합니다. 0개로 센 물품도 수량 실사에 포함됩니다. 목록과 이력에서 스캔, 수동 승인, 과거의 방법 미기록을 구분합니다. 같은 위치·상태 필터를 적용한 전체 결과를 CSV 또는 인쇄로 남길 수 있습니다.

수량 차이가 있으면 저장 전에 장부 수량, 실사 수량, 반영할 차이를 확인합니다. **차이·위치 변경 이력만 보기**를 누르면 선택한 기간과 위치에서 차이가 기록된 품목을 모아 볼 수 있습니다.

**발주 관리 → 부족 재고와 추가 주문**에서 현재 수량이 0이거나 최소 수량에 못 미치는 물품을 확인합니다. 담당자는 물품마다 주문 예정·보류·주문 완료와 의견을 기록합니다. 실제 입고는 물품을 받은 뒤 증빙 등록이나 간단입고에서 따로 확정합니다.

### 연번과 물품 고유번호

재고표의 왼쪽 **연번**은 프로젝트 전체의 등록 순서입니다. 검색·정렬·출력 범위를 바꿔도 같은 물품에 같은 연번이 표시됩니다. 연번 11번만 골라 스피드랙 물품요약표를 받으면 그 행에도 11번이 인쇄됩니다.

**고유번호**는 서울 기준 등록 연월과 해당 연도의 네 자리 순번으로 구성합니다. 2026년 11월에 등록한 그해 7,777번째 물품은 `26117777`입니다. 9,999건을 채우면 다음 물품은 `0001a`로 시작하고, 다음 묶음에는 `b`가 붙습니다. 2027년 1월 첫 물품은 `27010001`입니다. 재입고·이름 변경·보관 위치 이동 시 기존 번호를 유지합니다.

기존 물품은 남아 있는 최초 등록 이력 순으로 번호를 부여합니다. 등록 감사 이력이 없는 물품은 확인 가능한 가장 이른 물품 기록을 번호 배정에 사용합니다. 이 경우 화면의 등록일은 미확인으로 표시합니다. 같은 시각에 등록된 기존 물품의 순서는 물품 ID로 고정합니다.

### PC: 증빙에서 라벨까지

```mermaid
flowchart TD
  A[입고 검수] --> B{입력 방식}
  B -->|PNG·JPG·WebP·PDF| C[브라우저에서 읽기·문자 인식]
  B -->|CSV·엑셀에서 복사한 TSV| D[열 제목으로 표 분류]
  B -->|직접 입력| E[검수 표 작성]
  C --> E
  D --> E
  E --> F[구분·품명·규격·단위·수량·취득일 확인<br/>단가 미기재 구분·기존 물품 연결]
  F --> G[검수 확인 후 입고 확정]
  G --> H[권한이 있으면 원본을 보호 보관함에 연결]
  H --> I[서버에서 물품·입고·감사를 원자적으로 저장]
  I --> J[재고 갱신·스피드랙 물품요약표 PDF 생성]
  J --> K[A4 한 쪽에 최대 10품목 출력]
  I -->|응답 미확인| R[같은 요청 결과 다시 확인]
  R --> I
```

취득일이 다른 행은 날짜별 입고로 나눕니다. 인식의 분류 제안은 표시된 근거와 함께 수정할 수 있으며 자동 저장하지 않습니다. 원본 보호자료 연결은 실제 보관함 업로드 권한과 연결 기능이 있을 때 진행합니다. 이력의 **원본 미연결** 표시는 원본 보관 완료를 의미하지 않습니다.

입고 확정 단계에서 라벨 없이 저장하거나 곧바로 스피드랙 물품요약표 PDF를 받을 수 있습니다. 재고 인쇄의 ‘방금 입고한 물품’에서 나중에 인쇄할 수 있습니다. A4 한 장에 기본 최대 10행을 배치하고 각 행에 일련번호와 동일한 물품 QR 두 개를 인쇄합니다. **제품 부착용 라벨도 인쇄**를 선택하면 같은 PDF 뒤에 제품 부착용 시트가 붙습니다. 제품용은 2열 5행으로 한 장당 10칸입니다. **스피드랙 물품요약표 PDF 받기**로 다시 받거나 **제품 부착용 PDF만 받기**로 제품용 시트만 받을 수 있습니다. 기존 품목과 빈 양식은 재고 인쇄(라벨링) 탭에서 출력합니다. 요약표에서 긴 품명과 규격은 줄바꿈하고 필요한 만큼 행을 늘려 다음 쪽으로 넘깁니다. 고정 폭 제품 라벨에 전체 내용을 담을 수 없는 품목은 안내된 행을 확인하거나 요약표만 받을 수 있습니다.

### 모바일 QR 바로가기

휴대폰에서 `?view=operations-inventory&inventory=scan` 주소를 즐겨찾기나 홈 화면에 추가하면 QR 배부로 바로 들어갑니다. 로그인과 기관 권한 확인 후 **물품 QR 찍기**를 누릅니다.

```mermaid
flowchart TD
  A[QR 배부: 물품 스캔 시작] --> B[물품 QR 확인·카메라 끄기]
  B --> C[품명·규격·현재 재고 확인]
  C --> D[배부 수량 입력]
  D --> E[수령인 QR 스캔]
  D --> L[명부에서 수령인 선택]
  L --> M[이름 검색 또는 목록에서 한 명 선택]
  M --> N[품목·수량·수령인 확인 후 배부 확정]
  N --> G
  E --> F[수령인 QR 확인·카메라 끄기]
  F --> G[서버가 수령인·권한·재고 확인]
  G --> H[재고 차감·수령인·처리 계정·시각 기록]
  H --> I[배부 완료]
  I --> J[다음 물품 스캔]
  I --> K[방금 배부 취소·재고 원복]
  C --> R[물품 다시 스캔]
  E --> R
  G -->|결과 미확인| U[입력 잠금·같은 요청 결과 다시 확인]
  U --> G
```

수령인 QR을 스캔하면 배부를 요청합니다. 수령인 카드가 없으면 이름을 검색하거나 명부에서 한 명을 고릅니다. 선택한 사람과 품목·수량을 확인하고 배부를 확정하면 해당 수령인에게 출고가 기록됩니다. 물품·수량을 바꿔야 하면 저장 전에 다시 스캔으로 돌아갑니다. 저장 결과 미확인 중에는 새 스캔·다른 입력·새 요청을 막고 원래 요청을 확인합니다. 카메라 권한을 사용할 수 없는 환경에는 QR 내용 직접 입력 경로가 있습니다.

**수령인 QR 발급·인쇄**에서 기존 활성 교육생을 검색합니다. 첫 발급과 재발급은 새 무작위 토큰을 만들며 재발급한 순간 이전 QR은 무효입니다. **기존 QR 무효화**로 회수할 수 있고, 교육생 비활성화·삭제도 기존 QR을 무효화합니다. 명부를 복구해도 QR을 다시 발급해야 합니다. 발급은 교육생 로그인 계정을 만들지 않습니다.

## 3. 핵심 기능 코드와 API

전체 구현은 아래 모듈을 수정·검토합니다. 예시는 기존 세션의 현재 프로젝트와 화면이 제공한 값을 사용하며, 별도 익명 API나 서비스 키를 추가하지 않습니다.

### 증빙 업로드 선택·문자 추출·검수

[receipt-ocr.ts](../src/receipt-ocr.ts)의 `BrowserReceiptOCR.recognize(file, onProgress, signal?)`가 `ReceiptDraft`를 반환합니다. PDF는 문자층을 먼저 읽고, 충분한 문자가 없는 쪽은 이미지로 렌더링해 한국어·영어 OCR을 실행합니다. OCR worker·WASM·언어 자료·PDF 자산은 사이트에 포함하며 외부 OCR/Vision API로 원문을 보내지 않습니다. 파일 선택이나 인식 자체는 서버 업로드가 아닙니다.

```ts
import { BrowserReceiptOCR } from "./receipt-ocr";
import {
  adaptReceiptDraft, parseInventoryReceiptSheet,
  validateInventoryReceiptPreview,
} from "./inventory-receipt";

const abort = new AbortController();
const draft = await new BrowserReceiptOCR().recognize(
  file, progress => showProgress(progress.status, progress.progress), abort.signal,
);
const preview = adaptReceiptDraft(draft); // 검수 표에 표시한 뒤 사용자가 수정
// 표 입력 경로: parseInventoryReceiptSheet(csvOrTsvText)
const issues = validateInventoryReceiptPreview(reviewedPreview);
if (issues.length) showReviewIssues(issues); // 문제가 있으면 입고 확정하지 않음
// 화면 이탈·계정/프로젝트 변경 시 abort.abort()
```

[inventory-receipt.ts](../src/inventory-receipt.ts)는 `adaptReceiptDraft`, `parseInventoryReceiptSheet`, `inventoryCategorySuggestion`, `validateInventoryReceiptPreview`를 제공합니다. CSV/TSV는 `구분,물품명,물품 규격,수량,단위,단가,취득일` 같은 열 제목을 인식합니다. Excel 통합문서(.xlsx)는 파일을 올리거나 표를 복사해 붙여넣어 검수할 수 있습니다. 수식·HTML·URL은 일반 문자열로 다루고 실행하지 않습니다.

이미지/PDF는 20MB·PDF 5쪽, 이미지 2,400만 픽셀 이내이며 처리 제한 시간은 120초입니다. CSV/TSV는 512KB·100품목·20열·셀당 2,000자 이내입니다. 누락·잘못된 수량과 단가는 `null`, 미확인 날짜는 빈칸으로 남깁니다. 수량·취득일은 확인이 필요하고 단가는 미기재임을 보존한 채 저장할 수 있습니다. 분류는 원문을 우선하고 규칙 제안에는 제안임을 표시합니다.

### 스피드랙 물품요약표와 제품 부착용 시트

[inventory-label-pdf.ts](../src/inventory-label-pdf.ts)는 `pdf-lib`·`qrcode`와 사이트에 포함한 한글 글꼴을 사용합니다.

```ts
import { downloadInventoryLabelsPDF } from "./inventory-label-pdf";

await downloadInventoryLabelsPDF([{
  projectId, itemId, category, name, spec,
  quantity: confirmedQuantity, unit, acquiredOn: confirmedDate,
  location, quantityType: "received",
}], { signal: abort.signal, layout: "rack" });
```

`generateInventoryLabelsPDF(inputs, options?)`는 `Promise<Uint8Array>`, `downloadInventoryLabelsPDF`는 다운로드까지 수행하는 `Promise<void>`를 반환합니다. 단일 품목용 `generateInventoryLabelPDF`·`downloadInventoryLabelPDF`도 제공합니다. 한 번에 최대 100행을 전달합니다. 스피드랙 요약표는 불변 물품 ID가 같은 행을 모아 장당 기본 최대 10행으로 배치합니다. `rack-product`는 요약표 뒤에 제품 부착용 10칸 시트를 추가하고 `product`는 제품용 시트만 생성합니다. 빈 양식은 빈 배열과 `blankTemplate: true`를 전달해 생성합니다. `detail`은 기존 품목별 상세 라벨과 별도로 연결한 QR·바코드 출력에 사용합니다. 한글 글꼴과 라이선스도 PDF에 포함합니다.

물품 QR 내용은 `hwasun:inventory:v1:item:<project UUID>:<item UUID>`입니다. 재고·취득일·이름·연락처·권한을 QR에 넣지 않습니다. 수령인 QR은 `hwasun:inventory:v1:recipient:<project UUID>:<무작위 token UUID>`이며 `generateRecipientQrPDF`·`downloadRecipientQrPDF`로 출력합니다. 수령인 출력물에 표시되는 이름·기관번호는 QR 데이터와 별개인 개인정보이므로 필요한 사람에게만 전달·보관합니다.

### 모바일 카메라와 두 단계 배부

[inventory-qr-camera.ts](../src/inventory-qr-camera.ts)의 API는 다음과 같습니다. 생성자만으로 카메라가 켜지지 않습니다.

```ts
import { InventoryQrCamera } from "./inventory-qr-camera";

const camera = new InventoryQrCamera();
await camera.start(videoElement, qrText => acceptCurrentScan(qrText), status => {
  showCameraMessage(status.message);
}); // 사용자의 스캔 시작 버튼에서 호출
camera.stop(); // 재사용 가능: 탭·단계 이동, 다시 스캔, 권한 재확인
// 화면 객체를 완전히 버릴 때만 camera.dispose(); dispose 후 재사용 불가
```

`start(video, onDecoded, onStatus?)`는 후면 카메라를 우선하며 음성을 요청하지 않습니다. 배부용 단일 스캔은 최대 640×480 프레임에서 코드를 확인한 뒤 카메라를 닫습니다. 간단입고의 연속 스캔은 최대 1280×720 영상을 요청해 안내선 중앙을 먼저 읽고, 한 코드의 조회가 끝나면 같은 카메라에서 다음 물품을 읽습니다. 중지 후 늦게 허용된 카메라·이전 스캔의 늦은 판독도 현재 단계에 붙이지 않습니다. 숨김·`pagehide`·video 제거·명시적 중지에서 트랙을 정리합니다. HTTPS·권한·카메라 없음·다른 앱 사용 오류는 한국어로 안내합니다.

실제 React의 `ScanPanel`과 `SmartInventoryWorkspace.acceptScan`은 [smart-inventory-workspace.tsx](../src/smart-inventory-workspace.tsx)에 있습니다. `parseInventoryQR`가 현재 프로젝트와 예상 종류를 확인하고, 컨트롤러의 `resolve`가 서버에서 물품 또는 활성 수령인 토큰을 조회합니다. 물품 확인 후 수량 입력을 거쳐 수령인이 확인되면 다음 명령을 전송합니다.

```ts
await smartInventory.command({
  type: "dispatch", id: crypto.randomUUID(), date: seoulToday(),
  itemId: scannedItem.item.id,
  expectedItemRevision: scannedItem.item.revision,
  recipientToken: scannedRecipient.qrToken!, // 활성 토큰 조회를 마친 수령인
  quantity: reviewedQuantity,
  reason: "물품 QR·수령인 QR 확인 배부",
});
```

### 저장·재시도·취소·수량 수정

| 모듈/API | 역할 |
| --- | --- |
| [smart-inventory-types.ts](../src/smart-inventory-types.ts) | `smart-inventory-1` 계약, 스냅샷·명령·저장 확인 응답 타입 |
| [smart-inventory-model.ts](../src/smart-inventory-model.ts) | QR 생성·종류/프로젝트 확인, 응답·명령 검증, 미확인 단가를 제외한 금액 계산 |
| [smart-inventory-repository.ts](../src/smart-inventory-repository.ts) | `read(scope)`, `command(scope, requestId, command)`, `resolve(scope, kind, value)`, 호출 전후 현재 계정과 응답 연결 확인 |
| [smart-inventory-controller.ts](../src/smart-inventory-controller.ts) | `connect`, `refresh`, `command`, `retry`, `resolve`, `pause/resume`, `suspend/disconnect`; 미확인 요청과 현재 화면 수명 관리 |

명령은 `saveItem`, `receive`, `issueRecipientQr`, `revokeRecipientQr`, `dispatch`, `saveMovement`, `correctQuantity`, `cancel`입니다. 신규 입고는 품목 저장과 구매 원장을 한 트랜잭션에서 처리합니다. 수령인 QR은 `expectedRevision`으로 발급 상태 경합도 검사합니다.

```ts
await smartInventory.command({
  type: "cancel", entity: "movement", id: movement.id,
  expectedRevision: movement.revision, reason: "현장 취소·재고 원복",
});

await smartInventory.command({
  type: "correctQuantity", entity: "movement", id: movement.id,
  expectedRevision: movement.revision, lineIndex: null,
  quantity: reviewedQuantity, reason: correctionReason,
});
// 입고 행의 수량 수정은 entity:"purchase", lineIndex:해당_행_번호 사용
```

위 두 예시는 각각 현재 유효한 기록에 적용하는 독립 작업입니다. 취소한 기록에 다시 수량 수정을 보내지 않습니다. 화면의 취소 버튼은 원복 사유를 기록하고, 수량 수정은 입력한 사유 또는 표시된 기본 사유를 기록합니다.

모든 쓰기는 요청 UUID와 정확한 원래 명령을 보존합니다. 저장 응답을 잃으면 `retry()`가 같은 UUID·본문을 재전송하여 기존 처리 결과를 확인합니다. 성공 확인 전 입력을 바꾸거나 UUID를 새로 만들면 중복 배부를 막을 수 없으므로 컨트롤러가 이를 차단합니다. 확인된 버전 충돌은 최신 원장을 읽고 다시 검수합니다.

물품 화면은 진입과 저장 직후 원장을 조회합니다. 화면 상단 **마지막 확인**은 마지막으로 성공한 조회 시각(한국 시간)입니다. 다른 담당자의 변경을 확인하려면 **공동 원장 새로고침**을 누르세요. 일반 화면은 마지막 조회 후 15분이 지나 창으로 돌아오거나 네트워크가 다시 연결될 때 한 번 새로 읽습니다. 수령인·입출고, 증빙 작업 중이거나 카메라가 열린 화면은 복귀 시 권한을 다시 확인합니다. 화면을 열어 둔 시간에 비례하는 재고 조회나 실시간 채널 연결은 발생하지 않습니다.

계정·프로젝트가 같고 일시적으로 권한을 재확인할 때는 입력을 화면에서 숨겨 이 창의 메모리에 보존합니다. 계정/프로젝트 변경이나 권한 거부 시에는 입력·수령인·카메라·진행 중 판독·PDF와 늦은 응답을 제거합니다. 재고 개인정보를 localStorage에 보관하거나 오프라인 쓰기 대기열로 만들지 않습니다.

## 4. 처음 실행하는 개발자용 검증·배포·운영 가이드

### 1단계: 기존 저장소와 개인 작업 폴더 준비

Node.js 22.12 이상과 npm, Git이 필요합니다. 저장소 접근 권한이 있는 본인 계정으로 기존 저장소를 엽니다. 새 Supabase 프로젝트나 Sites 사이트를 만들 필요가 없습니다.

```sh
git clone https://github.com/hwasun-admin-team/hwasun-admin-platform.git
cd hwasun-admin-platform
npm run team:worktree -- 본인_GitHub계정 smart-inventory-followup
```

`본인_GitHub계정`은 저장소에 등록된 본인의 `wngk1149-spec`, `OHJOOHEE`, `wwemy28-dev` 중 하나로 바꿉니다. 명령이 출력한 새 폴더로 이동한 뒤 실행합니다. 이미 개인 작업 폴더가 있다면 해당 폴더를 계속 사용하고 다른 사람의 브랜치를 바꾸지 않습니다.

```sh
npm ci --cache /tmp/hwasun-npm-cache
npm run team:hooks -- 본인_GitHub계정
npm run dev:collab
```

터미널에 출력된 실제 localhost 주소를 브라우저에서 엽니다. 기본 포트는 4173이며 사용 중이면 다른 포트가 표시됩니다. `?view=operations-inventory`가 구매·물품 주소입니다. `dev:collab`은 DB 설정을 강제로 제거하는 개인 화면 미리보기이므로 보호된 실제 원장은 로그인·권한 안내 상태로 보일 수 있습니다. 이 화면을 위해 실제 개인정보나 운영 DB 설정을 넣지 않습니다. 실제 재고 흐름은 아래 합성 자료 시험과 승인된 기존 연결에서 확인합니다.

일반 `npm run dev`와 `npm run build`는 OCR·문서 자산을 준비합니다. 의존성이 준비된 환경에서 OCR 브라우저 시험이 자산 누락을 알리면 `node scripts/build-receipt-ocr.mjs`를 실행합니다. 공개 인터넷 CDN을 허용해야만 작동하는 OCR 구성으로 바꾸지 않습니다.

### 2단계: 환경키의 의미 확인

[.env.example](../.env.example)은 설정 이름의 예시입니다. 기존 승인 대상은 `hwasun-admin-dev`이고 공개 연결 URL은 이 파일과 기존 [DB 안내](database-connection.md)에 있습니다. 게시 담당자가 기존 연결에서 확인한 공개 설정을 빌드 입력으로 전달합니다.

| 환경변수 | 의미 |
| --- | --- |
| `VITE_DATA_MODE=demo` | DB 미연결 개발 안내·체험. 스마트 재고의 실제 공동 저장을 대신하지 않음 |
| `VITE_DATA_MODE=supabase` | 승인된 기존 DB 연결을 사용하는 개발/시험 설정 |
| `VITE_SUPABASE_URL` | 기존 승인 프로젝트 URL |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | 브라우저용 공개 publishable 키; 실제 권한은 Auth·프로젝트·RLS가 검사 |

`VITE_` 값은 브라우저 빌드에 포함됩니다. 비밀번호·서비스 역할 키·secret 키·DB 접속 문자열을 넣지 않습니다. 다른 사람의 `.env`·인증파일을 복사하거나 키를 채팅·커밋·스크린샷에 남기지 않습니다. production 빌드는 연결 설정이 없으면 쓰기를 차단하므로 DB 미연결 검사용 빌드를 기존 게시본 위에 올리지 않습니다.

### 3단계: 로컬 자동 검사

먼저 현재 변경의 타입·모델·DB·화면 검사를 수행합니다. 아래 명령은 원격 DB에 가상 재고나 사람을 만들지 않습니다.

```sh
npm run typecheck
npm test
npm run build
npm run test:e2e
npm run test:auth-ui
```

브라우저 검사는 기본 `/usr/bin/chromium`을 사용합니다. 다른 환경은 `CHROMIUM_PATH`에 설치된 실행 파일의 경로를 지정합니다. 재고 관련 검사를 빠르게 확인할 때에는 다음 파일들을 지정할 수 있습니다. 전체 검사가 이미 같은 최종 소스에서 통과했다면 [검사 재사용 절차](collaboration/DELIVERY-OPTIMIZATION.md)를 따릅니다.

```sh
npx vitest run tests/smart-inventory-db.test.ts tests/smart-inventory-model.test.ts tests/smart-inventory-repository.test.ts tests/smart-inventory-controller.test.ts tests/inventory-receipt.test.ts tests/inventory-label-pdf.test.ts tests/inventory-qr-camera.test.ts
npx playwright test tests/e2e/inventory-qr-camera.spec.ts
npx playwright test --config playwright.auth.config.ts tests/auth-e2e/smart-inventory-route.spec.ts
```

[DB 시험](../tests/smart-inventory-db.test.ts)은 로컬 PGlite에서 실제 마이그레이션과 합성 계정·명부·재고로 RLS·요청 재시도·버전 충돌·재고·QR 회수를 확인합니다. [연결 화면 시험](../tests/auth-e2e/smart-inventory-route.spec.ts)은 실제 앱 진입점을 사용하되 Auth/RPC/Realtime을 합성 응답으로 대체합니다. [카메라 시험](../tests/e2e/inventory-qr-camera.spec.ts)은 합성 QR 픽셀을 브라우저 video에 흘려 실제 ZXing 판독과 트랙 해제를 검사합니다. 이 시험들의 통과를 실제 두 사용자·실제 카메라 권한 검증으로 표시하지 않습니다.

### 4단계: 기존 DB에 적용할 버전 대조

게시 담당자는 기존 승인 프로젝트의 마이그레이션 ledger와 현재 Git의 선행 마이그레이션을 대조합니다. 스마트 재고는 기존 운영 원장·업무 권한·명부 생명주기 함수를 참조하므로 새 파일만 임의로 떼어 적용하지 않습니다. 같은 version이 적용됐으면 전문/해시를 비교하고 다시 실행하지 않습니다. 미적용 SQL은 검토한 실제 마이그레이션을 기존 승인 연결로 적용하고, 적용 결과·RPC·RLS·실행 역할·advisor 결과를 기록합니다. 원격 적용이 확인되기 전에는 새 재고 클라이언트를 게시하지 않습니다.

운영 검증에서 실제 명부·재고를 소스나 시험 fixture에 복사하지 않습니다. 읽기 확인은 필요한 상태·집계로 기록하고, 쓰기 시험은 승인된 시험 자료와 범위에서만 합니다. 업무 이력을 시험 정리 목적으로 임의 삭제하지 않습니다.

### 5단계: 검토한 소스를 기존 사이트에 게시

개인 브랜치의 draft PR과 검토·필수 CI를 거쳐 `develop`·`release/production`에 반영합니다. [기존 Sites 배포 절차](collaboration/DEPLOYMENT-SETUP.md)와 [준비 도구 사용법](collaboration/DELIVERY-OPTIMIZATION.md)에 따라 `npm run sites:prepare-release`로 검증한 GitHub SHA와 기존 Sites 소스를 맞춥니다. 네이티브 Sites에서 버전을 저장하고 그 버전을 게시한 뒤 deployment가 실제 성공했는지 확인합니다. GitHub merge나 로컬 빌드 성공만으로 게시됐다고 표시하지 않습니다.

게시 대상은 기존 `https://hwasun-admin-review-20261103.parkjuha.chatgpt.site`이며 기존 Site ID·주소·공개 범위를 유지합니다. 공개 사이트 방문과 보호된 내부 원장 접근은 별개입니다. 이전 성공 Sites 버전과 DB 적용 버전을 기록하여 문제가 생기면 복구할 수 있게 합니다. 이전 프런트엔드 재게시만으로 DB 변경이나 입출고 자료가 원복되지는 않습니다.

### 6단계: 현장 확인과 일상 운영

PC에서 증빙 원문과 검수 행을 대조하고 취득일·단위·수량을 확인합니다. A4 출력 배율은 100%로 설정하고 각 칸의 QR이 해당 물품을 여는지 확인한 뒤 절취합니다. 실제 증빙 원본을 보관함에 연결했는지와 인쇄물 보관 위치를 확인합니다.

모바일은 기존 HTTPS 사이트에서 후면 카메라 권한을 허용해 물품 → 수량 → 수령인 순서를 확인합니다. Android와 iPhone/iPad Safari의 실제 카메라 권한·초점·화면 복귀·다른 앱의 카메라 사용·인쇄 QR 판독은 현장 기기로 확인해야 합니다. 자동검사는 합성 영상 기반이며 실제 iOS 하드웨어 검증은 미실시입니다. 행정망 정책이 카메라나 기존 Supabase의 HTTPS 연결을 차단하면 해당 정책에 맞는 허용 경로를 확인합니다. 연결 복구 후 원장의 마지막 확인 시각을 확인합니다.

잘못 배부했으면 완료 화면의 **방금 배부 취소·재고 원복** 또는 **최근 입출고**의 취소/수량 수정을 사용합니다. 통신 오류로 결과가 미확인이면 같은 요청 확인부터 진행합니다. 이미 처리된 줄을 새 입고·새 배부로 다시 만드는 방식으로 맞추지 않습니다. 분실된 수령인 QR은 무효화·재발급하고, QR 인쇄물의 개인정보와 기존 무효 QR을 기관 기준으로 회수합니다.
