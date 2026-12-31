# 2026 스윙프렌즈 연말파티 어워즈 · 최애 리더 · 팔뤄 투표

스윙프렌즈 연말파티에서 **최애 리더 / 최애 팔뤄**를 뽑는 **독립형 투표 & 실시간 결과 웹앱**입니다.
딥 미드나잇 네이비 + 샴페인 골드의 **재즈 라운지 · 어워즈** 무드로 만들었고,
구글 시트·별도 서버 없이 **Cloudflare Pages + Pages Functions + D1** 무료 티어로 돌아갑니다.

- 투표 페이지: `/` (`index.html`) — 스마트폰에서 한 손으로 작성
- 실시간 결과: `/results` (`results.html`) — 스마트폰 + 빔프로젝터(1280px+) 시상식 화면
- 진행자 모드: `/admin` (`admin.html`) — 투표 열기/닫기 · 행사 설정 · 투표 삭제 · CSV
- 결과 발표 무대: `/reveal` (`reveal.html`) — 진행자 인증 후 **올해의 최애 리더 1위 · 최애 팔뤄 1위만** 크게 공개(실명 + 전체 투표 대비 득표율 + 컨페티 연출)

투표는 **1인 1표(최애 1명 — 리더 or 팔뤄 중 하나)** 구조입니다.

## 화면 흐름

### 1) 투표 페이지 `/`
- 히어로: `2026 SWING FRIENDS` / `연말파티 어워즈` / `올해의 최애 리더 · 팔뤄 투표`
- **문항 1** — “1. 자신의 닉네임을 적어주세요!”
  - 체크박스 2개가 라디오처럼 **서로 배타적**으로 동작
  - `닉네임` 체크 → 닉네임 입력칸 표시·필수 (최대 20자)
  - `익명` 체크 → 입력칸 숨김·비활성, DB에는 `is_anonymous=1`, `voter_name='익명'`으로 저장
- **문항 2** — “2. 동호회 생활에서, 수업에서 혹은 소셜에서 떠오르는 나만의 최애 리더 or 팔뤄를 선정해주세요!”
  - 역할 2택 버튼: `👑 리더` / `🌹 팔뤄`
  - 최애 닉네임 입력 (최대 30자, 앞뒤 공백 정리 후 저장)
- **문항 3** — “3. 최애 리더 or 팔뤄에게 한 마디”
  - textarea 최대 300자, 실시간 글자수 카운터
- `투표 제출하기 ✨` — 중복 클릭 방지, 서버·클라이언트 양쪽 유효성 검사, 오류는 폼 안에 안내
- 제출 완료 화면: 보낸 사람 / 최애 구분 / 최애 / 한 마디 요약 + `실시간 결과 보러 가기` 버튼(`/results`)
- 하단 작은 링크: `실시간 결과 보기 →`
- **이미 투표한 브라우저**로 다시 들어오면(서버 쿠키 `av_voted` 또는 `localStorage` 완료 플래그) 폼 대신 `이미 소중한 한 표를 보내셨어요!` 완료 카드 + `실시간 결과 보러 가기` 버튼이 보입니다.
- 투표가 닫히면(`open=false`) 폼 대신 `투표가 마감됐어요` 카드가 보입니다.

### 2) 실시간 결과 `/results`
- 상단 KPI 4개: **총 투표 수 · 최애 리더 표 · 최애 팔뤄 표 · 한 마디 수**
- 탭 필터: `전체` / `👑 최애 리더` / `🌹 최애 팔뤄`
- **TOP 랭킹 — 리더와 팔뤄를 섞지 않고 두 개의 독립 섹션으로 분리**
  - **👑 최애 리더 TOP 3** 시상식대 + 리더 전체 순위 (비율은 **리더 총 표** 기준)
  - **🌹 최애 팔뤄 TOP 3** 시상식대 + 팔뤄 전체 순위 (비율은 **팔뤄 총 표** 기준)
  - 각 시상식대는 3열 계단형: 왼쪽 **2위 은색 단상** · 가운데 **1위 금색 단상(왕관 + 골드 글로우)** · 오른쪽 **3위 동색 단상**. 단상 위에 메달·모자이크 닉네임·리더/팔뤄 뱃지·득표수·비율·득표 막대가 올라갑니다. 아래에는 해당 역할의 전체 순위 리스트.
  - **데스크톱(1024px+, 빔프로젝터 1280×800)**: 두 섹션을 **2열 나란히** 배치해 한 화면에서 리더·팔뤄 TOP 3를 동시에 봅니다. **모바일(390px)**: 리더 섹션 → 팔뤄 섹션 **위·아래 배치**.
  - `전체` 탭은 두 섹션을 함께, `최애 리더` / `최애 팔뤄` 탭은 해당 섹션만 크게 보여 줍니다.
  - 동률이면 전체 순위는 공동 순위(1, 1, 3…)로 표시하고, 포디움은 순서대로 1·2·3위 메달을 답니다.
- **닉네임 스포일러 방지 (서버 사이드 마스킹)**: `/api/results` 응답 자체에서 최애 닉네임을 **첫 글자만 공개 + 나머지 글자 수만큼 모자이크**로 내려보냅니다(`nameFirst`, `nameMaskCount`, `nameMasked` 예: `스●●●`). 한 마디 피드의 받는 사람(`targetNameMasked`)도 동일하며, 후보를 클릭해 필터링할 때 쓰는 `key`/`targetKey`는 닉네임을 드러내지 않는 안정적인 익명 해시(`c…`)입니다. 화면의 뒤 글자는 픽셀 모자이크 블록으로 렌더링하며 원본 글자는 DOM에 들어가지 않습니다. **`/admin`·`/api/admin/votes`는 시상식 발표용으로 원본 실명을 그대로** 보여 줍니다.
- **최애에게 온 한 마디 피드**: 받는 사람(모자이크) + 리더/팔뤄 뱃지 + 한 마디 + `from. 보낸사람`(익명이면 `from. 익명`) + 시각
  - 현재 탭에 맞춰 표시됩니다: `전체` 탭은 모든 한 마디(최신순), `최애 리더` / `최애 팔뤄` 탭은 그 역할에게 온 한 마디만.
  - 포디움 카드나 순위 행을 **클릭하면 그 후보에게 온 한 마디만 필터링**됩니다. (다시 클릭하거나 `전체 보기 ✕`)
- `새로고침` 버튼 + `10초 자동 갱신` 토글 스위치 (기본 ON, 설정은 브라우저에 저장)
- `투표 페이지로` 버튼(`/`), `LIVE` 배지, 마지막 갱신 시각, 투표 마감 시 `투표 마감` 칩
- **비밀키/비공개 모드 없음** — `/results`를 열면 누구나 바로 실시간 집계를 볼 수 있습니다.
- 빔프로젝터(1280×800)에서 첫 화면에 KPI → 탭 → TOP 포디움이 한 번에 들어오도록 구성했습니다.
- **디자인 테마**: 2026 SWING FRIENDS 연말파티 공식 포스터 세트 — 딥 웜 블랙(`#080604`~`#140F09`) + 샴페인/앤티크 골드(`#F2D78A`, `#E6BD63`, `#A88136`) + 앰버 보케. 상단에 포스터의 골드 글리터 밴드(`assets/party-glitter.jpg`), `SWING FRIENDS` 로고(`assets/swing-friends-logo.png`), 스크립트체 `Goodbye 2026, Hello 2027`(Great Vibes), `스프 어워드 · 최애 리더 · 팔뤄 투표`, 메타 배지 `2026. 12. 31. (목) · 새해 카운트다운 이후 발표 · SWING TIME BAR`, 그 아래 마감 안내 칩 `투표는 12/31 23:59까지 진행`(투표·결과 페이지). 기본 설정값도 이 카피에 맞춰 두었고(예전 시드 값 `연말파티 어워즈`·`올해의 최애 리더 · 팔뤄 투표`는 새 카피로 자동 이전), `/admin`에서 바꾼 타이틀·부제는 그대로 반영됩니다.

### 3) 결과 발표 전용 무대 `/reveal` (시상식 발표용)
- **진행자 인증 필수**: 기존 관리자 로그인(`POST /api/admin/login` · `av_admin` 쿠키)으로 `GET /api/admin/votes`를 통과해야만 실명·득표율을 불러옵니다. 로그인 전에는 `발표 전 잠금 화면 · 진행자 비밀번호를 입력하면 시상식 결과가 열립니다` 잠금 화면만 보이고, 실명·결과는 DOM에도 들어가지 않습니다. `<meta name="robots" content="noindex, nofollow">`.
- 상단 공식 포스터 헤더 재사용: `SWING FRIENDS` 로고 · `Goodbye 2026, Hello 2027`(Great Vibes) · `스프 어워드`(행사 타이틀) · `2026. 12. 31. (목) · 새해 카운트다운 이후 발표 · SWING TIME BAR` · 딥 웜 블랙 & 골드(`party-glitter.jpg`) 무드. 오른쪽 위 은은한 유틸리티: `↻ 새로고침` · `관리자로 돌아가기`(`/admin`).
- **딱 두 장의 카드만** (한 마디 피드·전체 순위표 없음): **👑 올해의 최애 리더 (1위)** · **🌹 올해의 최애 팔뤄 (1위)**
  - **닉네임 전체 실명 공개** — 별칭(같은 사람 합치기)까지 합산된 대표 닉네임 그대로(모자이크 없음).
  - **전체 투표 수 대비 득표율을 가장 크게** (예: `35.3%`) → 아래 은은한 보조 표기 `(리더 부문 54.5%)`. **득표 수(`N표`)·총 투표 수 숫자는 화면에 노출하지 않는다** (비율만 표시). 전체 득표율은 `count ÷ totals.total`, 부문 득표율은 `count ÷ totals[role]`, 둘 다 소수 첫째 자리 반올림(정수면 소수점 생략).
  - **동점(공동 1위)**: 1위가 2명 이상이면 `공동 1위 · N명` 배지와 함께 닉네임을 모두 표시.
  - **빈 상태**: 해당 역할 표가 없으면 `집계 중`.
- **시상식 연출**: 처음 열면 두 카드 모두 `🏆 ?` 베일 상태로 시작(공개 전에는 실명·득표율이 DOM에 없음). 하단 버튼 `👑 최애 리더 공개`(골드 컨페티) · `🌹 최애 팔뤄 공개`(로즈·골드 컨페티) · `✨ 둘 다 공개` · `다시 가리기`(리허설·포토타임용). 컨페티는 가벼운 Canvas 파티클이며 `prefers-reduced-motion`이면 생략.
- **데스크톱 1280×800 / 1920×1080 빔프로젝터**: 스크롤 없이 헤더·두 카드·컨트롤이 한 화면에 꽉 차도록 `vh`/`clamp` 기반 반응형. **모바일 390px**: 두 카드를 세로로 배치, 가로 넘침 없음.
- `/admin` 상단의 **`🎬 결과 발표 페이지 열기`** 버튼으로 바로 들어옵니다.
- 미리보기(데모) 모드에서도 `/reveal.html`을 열 수 있습니다(다른 페이지처럼 아무 비밀번호나 통과).

### 4) 진행자 모드 `/admin` (가벼운 관리 페이지)
- `ADMIN_PASSWORD` 비밀번호로 보호 (HttpOnly + Secure + SameSite=Strict 서명 쿠키 12시간)
- 대시보드: KPI 요약, **투표 열기/닫기**, **행사 타이틀·부제·공지·같은 사람 합치기(별칭) 수정**, 투표 내역 목록, **개별 삭제**(확인창), **CSV 다운로드**, 로그아웃
- **같은 사람 합치기 (별칭)** — `aliases` 설정 textarea에 한 줄에 하나씩 `대표닉네임 = 별명1, 별명2` 형식으로 적으면 저장 즉시 대표 닉네임으로 합산됩니다(예: `기업사장 = 기사`). `#` 주석·빈 줄·`=` 없는 줄은 무시하고, 쉼표는 전각(`，`)도 허용합니다. 공백·대소문자·전각 변형은 기존 `target_key` 정규화가, 다른 표기는 별칭 규칙이 묶습니다. 리더/팔뤄 분리 집계는 그대로 유지되고, **원본 투표 행은 지워지지 않으며** 관리자 목록에는 원본 표기(`기사`) 옆에 작은 태그 `→ 기업사장`이 붙습니다. **공개 `GET /api/config`·`GET /api/results` 응답에는 `aliases`와 별칭 규칙·원본 별명을 절대 내려보내지 않습니다**(닉네임 스포일러 방지 — 공개 결과에는 합산된 대표 닉네임만 기존 방식으로 모자이크 처리).
- **`+ 투표 직접 추가` (관리자 전용 · 중복 허용)** — 설정 카드 아래 카드에서 진행자가 참가자 투표를 대신 넣습니다(익명 체크 ↔ 보낸 사람 닉네임, 리더/팔뤄, 최애 닉네임, 한 마디(선택) → `표 추가하기`). 일반 투표와 달리 `av_voted` 쿠키를 검사하지 않고(쿠키도 발급/변경하지 않음) 닉네임 중복 검사도 하지 않으며, **투표가 마감(`open:false`) 상태여도 추가됩니다**. 입력값 검증 규칙은 일반 투표와 같습니다. 추가 성공 시 상단 통계·목록을 바로 새로고침하고 입력칸을 비워 연속 입력이 편합니다.
- CSV 열: `번호, 보낸사람, 익명, 구분, 최애, 한마디, 보낸시각` (UTF-8 BOM → 엑셀에서 바로 열림)
- 미리보기(데모) 모드에서는 **아무 비밀번호나 통과**합니다.

## 폴더 구성

```
swing-awards-vote/
├─ index.html              투표 페이지 (/)
├─ results.html            실시간 결과 페이지 (/results)
├─ admin.html              진행자 페이지 (/admin)
├─ reveal.html             결과 발표 전용 무대 (/reveal — 진행자 인증 필수)
├─ style.css               공용 디자인 (딥 웜 블랙 · 샴페인 골드 시상식)
├─ common.js               공용 도우미 (API 요청 · 모드 감지 · 이스케이프 · 시간 포맷 · 토스트)
├─ demo.js                 로컬 미리보기 전용 저장소 (localhost/127.0.0.1/file: 에서 /api 없을 때만)
├─ app.js                  투표 페이지 로직
├─ results.js              결과 페이지 로직 (탭 · 랭킹 · 필터 · 자동 갱신)
├─ admin.js                진행자 페이지 로직
├─ reveal.js               발표 페이지 로직 (인증 게이트 · 베일/공개 · 득표율 계산 · Canvas 컨페티)
├─ schema.sql              D1 테이블 + 기본 설정
├─ assets/
│  ├─ fonts/
│  │  ├─ PretendardVariable.woff2        한글 본문 (가변 폰트)
│  │  ├─ PlayfairDisplay.woff2           영문 세리프 (가변, 400–900)
│  │  ├─ PlayfairDisplay-Italic.woff2    영문 세리프 이탤릭
│  │  └─ GreatVibes-Regular.woff2        포스터 스크립트체 (Goodbye 2026, Hello 2027 · Google Fonts OFL)
│  ├─ party-glitter.jpg    포스터 상단 골드 글리터·컨페티 밴드 (크롭)
│  ├─ swing-friends-logo.png  SWING FRIENDS 로고 (투명 배경 크롭)
│  ├─ favicon.svg
│  └─ og-awards.png        공유 미리보기 이미지 (1200×630, 포스터 컨셉)
├─ functions/
│  ├─ _lib/
│  │  ├─ http.js           JSON 응답 · 요청 파싱 · 쿠키 도우미
│  │  ├─ auth.js           비밀번호 비교 · HMAC 서명 토큰/쿠키 (쿠키 이름 av_admin)
│  │  ├─ settings.js       기본 설정값 · D1 settings 읽기/쓰기 · 투표 수
│  │  └─ votes.js          입력 정리/검증 · target_key 정규화 · 랭킹/메시지 집계
│  └─ api/
│     ├─ config.js                 GET  /api/config
│     ├─ votes.js                  POST /api/votes
│     ├─ results.js                GET  /api/results
│     └─ admin/
│        ├─ login.js               POST /api/admin/login
│        ├─ logout.js              POST /api/admin/logout
│        ├─ config.js              PUT  /api/admin/config
│        └─ votes/
│           ├─ index.js            GET  /api/admin/votes · POST /api/admin/votes (진행자 전용 직접 추가)
│           └─ [id].js             DELETE /api/admin/votes/:id
├─ tests/
│  ├─ d1.mjs               로컬 테스트용 D1 어댑터 (Node 22 node:sqlite)
│  ├─ api.test.mjs         API 단위/통합 테스트 60건
│  ├─ serve.mjs            로컬 검증 서버 (정적 + 실제 Functions 모듈 실행)
│  └─ e2e.py               Playwright E2E 258건 + 미리보기 스크린샷
└─ previews/               미리보기 스크린샷 (로컬 전용, .gitignore)
```

## 배포 순서 (GitHub → Cloudflare Pages → D1)

> 이미 저장소 `https://github.com/minchaerry/swing-awards-vote` 가 만들어져 있다면 **2번부터** 하면 됩니다.

### 1) GitHub 저장소에 올리기
1. (새로 만들 때) `https://github.com/new?name=swing-awards-vote&visibility=public` 에서 저장소를 만듭니다.
2. 이 폴더(`swing-awards-vote/`)의 **안쪽 파일들이 저장소 최상위**에 오도록 올립니다. (`index.html`이 바로 루트에 있어야 합니다.)
   ```bash
   git remote add origin https://github.com/minchaerry/swing-awards-vote.git
   git push -u origin main
   ```

### 2) Cloudflare Pages 프로젝트 만들기
1. Cloudflare 대시보드 → **Workers & Pages → Create → Pages → Connect to Git**.
2. 저장소 `swing-awards-vote` 선택.
3. 빌드 설정은 비워 둡니다.
   - Framework preset: `None`
   - Build command: (비움)
   - Build output directory: `/` (또는 `.`)
4. **Save and Deploy** → `https://swing-awards-vote.pages.dev` 주소가 생깁니다.
   - `functions/` 폴더는 자동으로 Pages Functions가 됩니다. (`/results`, `/admin`은 Cloudflare Pages가 `results.html`, `admin.html`로 클린 URL 서빙)

### 3) D1 데이터베이스 만들기 + 스키마 적용
1. Cloudflare 대시보드 → **Storage & Databases → D1 → Create** → 이름 예: `swing-awards-vote-db`.
2. DB를 연 뒤 **Console** 탭에 루트의 `schema.sql` 내용을 통째로 붙여 넣고 실행합니다.
   - 터미널을 쓴다면: `npx wrangler d1 execute swing-awards-vote-db --remote --file=./schema.sql`
   - `votes`(투표 내역)와 `settings`(행사 설정, 기본값 포함) 테이블이 생깁니다.
3. 다시 할 일이 생기면(투표 내역을 비우고 새로 시작) Console에서 `DROP TABLE IF EXISTS votes;` 후 `schema.sql`의 `CREATE TABLE votes …` 부분만 다시 실행하거나, 관리자 페이지에서 개별 삭제하면 됩니다.

### 4) Pages 프로젝트에 D1 바인딩 연결
1. Pages 프로젝트 → **Settings → Bindings → Add → D1 database**.
2. Variable name: **`DB`** (정확히 이 이름)
3. D1 database: 위에서 만든 `swing-awards-vote-db` 선택.
4. Environment가 **Production**과 **Preview** 모두에 추가되도록 확인합니다.
5. 바인딩을 추가하면 자동으로 다시 배포되거나, **Deployments → ⋯ → Retry deployment**로 재배포합니다.

### 5) 관리자 비밀번호(비밀 변수) 넣기
Pages 프로젝트 → **Settings → Variables and Secrets → Add**:

| 이름 | 값 | 비고 |
| --- | --- | --- |
| `ADMIN_PASSWORD` | 원하는 관리자 비밀번호 | **필수** · Secret 선택 |
| `TOKEN_SECRET` | 길고 무작위인 문자열 | 선택 · 비우면 `ADMIN_PASSWORD`로 서명 |

> 💡 꼭 **Secret** 타입으로 넣고, 바꾼 뒤에는 **다시 배포**해야 반영됩니다.

### 6) 확인 · 행사 당일 체크리스트
- 투표 페이지: `https://swing-awards-vote.pages.dev/`
- 결과 페이지: `https://swing-awards-vote.pages.dev/results` (빔프로젝터에 띄우기)
- 진행자 페이지: `https://swing-awards-vote.pages.dev/admin`
- 결과 발표 무대: `https://swing-awards-vote.pages.dev/reveal` (진행자 비밀번호로 잠금 해제 → `👑 최애 리더 공개` / `🌹 최애 팔뤄 공개`; `/admin` 상단 `🎬 결과 발표 페이지 열기` 버튼)
- [ ] `/admin` 로그인 → 행사 타이틀·부제·공지(예: “23:00 투표 마감!”) 저장
- [ ] 테스트 투표 1건을 실제로 넣어 완료 화면 → `/results` 반영 확인 → **삭제** 버튼으로 테스트 데이터 정리
- [ ] 투표 페이지 링크를 단톡방/QR로 공유
- [ ] 시상식 시작: `/admin`에서 **투표 닫기** → `/results` 새로고침 → 시상
- [ ] 결과 발표: `/reveal` 로그인 → 두 카드는 `🏆 ?` 베일 상태로 시작 → 무대에서 `👑 최애 리더 공개` / `🌹 최애 팔뤄 공개`(또는 `둘 다 공개`) → 발표 후 `다시 가리기`로 리허설 가능
- [ ] 백업: `/admin` → **CSV 다운로드**
- [ ] 공유 썸네일(카카오톡 OG)을 쓰려면 `index.html`·`results.html`의 `og:image`를 배포 후 `https://swing-awards-vote.pages.dev/assets/og-awards.png` 절대 주소로 바꿔 주세요. (지금은 상대 경로)

## API 요약

| 메서드 | 경로 | 인증 | 설명 |
| --- | --- | --- | --- |
| GET | `/api/config` | — | 설정(`title`, `subtitle`, `notice`, `open`) + `totalVotes` + `alreadyVoted`(이 브라우저가 이미 투표했는지) |
| POST | `/api/votes` | — | 투표 1건 접수 (검증 후 D1 저장, 201 + `Set-Cookie: av_voted=…`) |
| GET | `/api/results` | — | KPI `totals` + `rankings`(`leader`/`follower`로 분리 — `all` 없음, **첫 글자 마스킹 + 익명 `key`**) + `messages`(최신순, 받는 사람 마스킹) + 설정 |
| POST | `/api/admin/login` | — | 비밀번호 확인 후 12시간 HttpOnly 서명 쿠키(`av_admin`) 발급 |
| POST | `/api/admin/logout` | 쿠키 | 로그아웃 (쿠키 삭제) |
| GET | `/api/admin/votes` | 관리자 | 전체 투표 내역(최신순) + 통계 + 설정 |
| POST | `/api/admin/votes` | 관리자 | **진행자 전용 직접 추가** — 쿠키(`av_voted`)·닉네임 중복 검사·마감 상태를 모두 무시하고 1건 저장(201, `Set-Cookie` 없음). 검증 규칙은 `POST /api/votes`와 동일 |
| DELETE | `/api/admin/votes/:id` | 관리자 | 투표 삭제 |
| PUT | `/api/admin/config` | 관리자 | `title`·`subtitle`·`notice`·`open` 부분 수정 |

### POST /api/votes 요청 본문
```json
{
  "voterName": "스윙걸",
  "isAnonymous": false,
  "targetRole": "leader",
  "targetName": "스윙보리",
  "message": "무대 위에서 제일 빛나는 리더! 🥂"
}
```
- `isAnonymous: true`이면 보낸 `voterName`은 무시되고 `voter_name='익명'`, `is_anonymous=1`로 저장됩니다.
- `targetRole`은 `leader`(리더) 또는 `follower`(팔뤄)만 허용.
- `message`는 빈 값 허용(0~300자), 나머지는 모두 필수.
- 서버 검증 오류 응답: `{ ok: false, error, field }` (예: `field: "voterName"`), 닫힌 상태: `403 { code: "votes_closed" }`.

### 중복 · 다중 투표 방지 (3중 방어 · IP 차단 없음)
> 파티장 공용 와이파이를 여러 명이 함께 쓰므로 **IP 기반 차단은 넣지 않습니다.**

1. **서버 쿠키 `av_voted`** — 투표 성공 시 `Set-Cookie: av_voted=<토큰>; Path=/; Max-Age=2592000; HttpOnly; SameSite=Lax`(HTTPS 요청이면 `; Secure`). `POST /api/votes`는 이 쿠키가 있으면 바로 `409 { code: "already_voted", error: "이미 투표하셨어요. 한 사람당 한 표만 가능해요." }`. `GET /api/config`의 `alreadyVoted`로 페이지 로드 시 바로 알 수 있습니다.
2. **`localStorage` 완료 플래그(`swing_awards_voted_v1`)** — 제출 성공 시 저장되고, 투표 페이지는 `config.alreadyVoted` 또는 플래그가 있으면 `이미 소중한 한 표를 보내셨어요!` 완료 카드를 보여 줍니다. 우회용 쿼리(`?reset=1` 등)는 두지 않았습니다.
3. **비익명 닉네임 중복(`voter_key`)** — `is_anonymous = 0`인 표의 `voter_name`을 `target_key`와 같은 `normalizeKey`(NFKC → 공백·제로폭 제거 → 소문자)로 비교해 이미 있으면 `409 { code: "duplicate_voter_name", field: "voterName", error: "이미 투표한 닉네임이에요. 한 사람당 한 표만 가능해요!" }`. 익명 표는 모두 `익명`으로 저장되므로 닉네임 중복 검사를 하지 않습니다(1·2번으로만 방지).
- 스키마 변경 없이 기존 `votes` 테이블을 그대로 씁니다(쿼리 시 정규화 비교).

### 동일 인물 집계 (`target_key` 정규화)
`target_key = NFKC 정규화 → 공백·제로폭 문자 제거 → 소문자`
- `스윙보리`, ` 스윙 보리 `, `스윙보리` → 모두 `스윙보리` 하나로 묶여 집계
- `Lindy루나`와 `lindy루나` → `lindy루나` 하나로 묶임
- 표시 이름(`name`)은 **그 그룹에서 가장 많이 쓰인 표기**(동률이면 먼저 쓰인 표기)를 사용합니다. 단, `aliases` 별칭 규칙에 걸린 후보(대표 자체 포함)는 항상 규칙 왼쪽에 적은 **대표 닉네임**을 표시 이름/키로 삼습니다.
- 랭킹은 `target_role`별로 완전히 분리해 집계합니다(공개 `/api/results`는 `rankings.leader` / `rankings.follower`만, 비율도 각 역할의 총 표 기준). 관리자 API의 내부 집계에는 참고용 `all`이 남아 있지만 화면에는 쓰지 않습니다.

### 설정 값 (`settings` 테이블 · `/admin`에서 수정)

| 키 | 기본값 | 설명 |
| --- | --- | --- |
| `title` | 연말파티 어워즈 | 행사 타이틀 (최대 60자) |
| `subtitle` | 올해의 최애 리더 · 팔뤄 투표 | 부제 (최대 80자) |
| `notice` | (빈 값) | 상단 공지 (비우면 안 보임, 최대 300자) |
| `open` | true | false면 새 투표 접수 거절 (결과 조회는 계속 가능) |
| `aliases` | (빈 값) | 같은 사람 합치기 규칙 — 한 줄에 `대표닉네임 = 별명1, 별명2` (관리자 전용 · 공개 응답 미노출, 최대 4000자) |

## 로컬에서 미리보기

```bash
# 1) 미리보기(데모) 모드 — 서버 없이 화면·흐름 확인 (localStorage에만 저장, 샘플 12표)
cd swing-awards-vote
python3 -m http.server 8000
# → http://localhost:8000/  ·  http://localhost:8000/results.html  ·  http://localhost:8000/admin.html  ·  http://localhost:8000/reveal.html (아무 비밀번호나 통과)

# 2) 실제 Functions + D1 어댑터로 로컬 실행 (Node 22+ 필요 · node:sqlite 사용)
node tests/serve.mjs 8787 test-pass-1234
# → http://127.0.0.1:8787/  ·  /results  ·  /admin  ·  /reveal (비밀번호 test-pass-1234)
# (또는 Cloudflare CLI가 있으면) npx wrangler pages dev . --d1=DB=<로컬 D1 이름 또는 ID> --binding ADMIN_PASSWORD=test1234
```

- 데모 모드는 **`localhost` / `127.0.0.1` / `file:`에서 `/api/config`가 JSON으로 응답하지 않을 때만** 켜집니다.
- **배포된 사이트에서는 서버·D1에 오류가 나도 절대 데모 데이터로 대체하지 않습니다.**

## 테스트

```bash
# 1) API 검증 (Node 22+ · 실제 Functions 핸들러를 node:sqlite D1 어댑터로 실행) — 60개
node tests/api.test.mjs

# 2) 문법 체크
for f in demo.js common.js app.js results.js reveal.js admin.js functions/_lib/*.js functions/api/*.js functions/api/admin/*.js "functions/api/admin/votes/[id].js" "functions/api/admin/votes/index.js"; do node --check "$f"; done

# 3) E2E + 미리보기 스크린샷 (Python playwright + Chromium) — 258개
python3 tests/e2e.py
```

- `tests/api.test.mjs`: 익명/닉네임 배타성, 입력 검증, `target_key` 정규화 집계, 대표 표기 선택, 동률 순위, 한 마디 최신순, **닉네임 마스킹·익명 키·공개 응답 실명 비노출·관리자 실명 유지**, **중복 투표 방지(쿠키 `av_voted` · 닉네임 중복 · 익명 다수 · `alreadyVoted`)**, 관리자 인증·설정·열기/닫기·삭제, DB/비밀번호 누락 처리, **관리자 전용 직접 추가(`POST /api/admin/votes`): 미인증 401 · 같은 닉네임 연속 추가 · 쿠키/마감 상태 무시 · 별칭 합산 결과 반영 · 일반 투표 중복 차단 유지**
- `tests/e2e.py`: 모바일 390×844 투표 플로우 전체(체크박스 배타성·검증·중복 클릭 방지·완료 화면·**제출 후 재방문 잠금 카드·쿠키 잠금**), 결과 페이지(**리더·팔뤄 분리 랭킹·섹션별 기준 비율**·탭·계단형 시상식대·모바일 3열 배치·모자이크·실명 미노출·후보 필터·10초 자동 갱신·새로고침), 데스크톱 1280×800(**두 시상식대 2열 동시 노출**), 관리자(로그인·열기/닫기·설정·실명 노출·CSV·삭제·로그아웃·**직접 추가로 같은 사람/같은 닉네임 2표 연속 → 목록·통계·`/results` 반영**·**🎬 결과 발표 페이지 열기 링크**), **발표 페이지 `/reveal`(미인증 잠금 화면·실명 미노출·로그인 후 베일→리더 공개→팔뤄 공개→둘 다 공개→다시 가리기·전체 투표 대비 %·부문 보조 %·공동 1위·1280×800·1920×1080 한 화면·모바일 390 가로 넘침 0)**, 데모 모드(발표 페이지 포함), OG 이미지 생성
- 스크린샷은 `previews/`에 저장됩니다. (`previews/`는 저장소에 올리지 않습니다.)

## 동작 메모 · 주의사항

- **중복 투표 방지**: ① 서버 쿠키 `av_voted`(30일, HttpOnly · SameSite=Lax) ② 브라우저 `localStorage` 완료 플래그 ③ 비익명 닉네임 중복(`normalizeKey` 비교). **IP 차단은 없음**(파티장 공용 와이파이). `/admin`에서 투표를 삭제해도 그 사람의 쿠키·로컬 플래그는 남으므로 같은 브라우저에서는 다시 투표할 수 없습니다(테스트는 새 브라우저/시크릿 창 또는 API로). 다른 기기·다른 브라우저에서 같은 닉네임은 ③이 막고, 익명은 ①②만으로 막습니다.
- **관리자 쿠키**는 `HttpOnly + Secure + SameSite=Strict`라 Cloudflare Pages(HTTPS)에서만 동작합니다. 로컬 검증(`http://127.0.0.1`)은 Chromium이 127.0.0.1을 안전한 출처로 취급해 쿠키가 그대로 동작합니다.
- **익명 투표**: `voter_name`에는 입력값 대신 항상 `'익명'`이 들어가고, API 응답에서도 `isAnonymous`인 표는 `voterName: '익명'`으로만 내려갑니다.
- **한 마디 XSS 방지**: 모든 화면은 `Awards.escapeHtml`로 이스케이프한 뒤 `textContent`/HTML 템플릿에 넣습니다.
- **자동 갱신**: `/results`에서 기본 10초 간격, 토글 상태는 `localStorage`(`swing_awards_auto_v1`). 탭을 다시 보면 즉시 한 번 갱신합니다.
- **포디움 vs 순위표**: 동률일 때 순위표는 공동 순위(1, 1, 3…), 포디움은 자리 순서대로 1·2·3위 메달을 답니다.
- **닉네임 마스킹 범위**: 공개 결과(`/api/results`·`/results`)에만 적용됩니다. 보낸 사람(`from.`)과 한 마디 본문, `/api/votes` 응답(본인이 방금 보낸 완료 화면), `/admin`·`/api/admin/votes`(CSV 포함)는 원본 그대로입니다. 1글자 닉네임은 첫 글자만 보입니다.
- **OG 이미지**: `assets/og-awards.png`(1200×630)는 `tests/e2e.py`의 `[C]` 단계에서 다시 만들 수 있습니다.
- **발표 페이지(`/reveal`) 스포일러 방지**: 데이터는 공개 `/api/results`가 아닌 진행자 전용 `GET /api/admin/votes`에서만 받습니다. 미인증 상태에서는 정적 HTML에 실명·결과가 없고, 로그인 후에도 카드를 공개하기 전까지는 실명·득표율을 DOM에 넣지 않습니다(베일 `🏆 ?`). 관리자 세션이 만료돼 401이 나면 결과를 지우고 잠금 화면으로 돌아갑니다. `/results`(공개 모자이크)와 `/`(투표)는 그대로입니다.
