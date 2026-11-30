# PRISM RUSH (프리즘 러시)

한 손가락으로 조준해 공을 쏘아, 내려오는 네온 유리 프리즘 벽을 부수는 아케이드 게임입니다. 한 판은 2~3분이고, 죽으면 바로 다시 시작합니다. 세로 화면 전용이며 완전히 오프라인으로 동작합니다. 이미지와 사운드 파일은 하나도 없고, 그래픽과 소리는 모두 코드로 만듭니다.

- 패키지 ID: `com.silkmini.prismrush`
- 스택: Vite + TypeScript(strict) + Canvas 2D (물리/충돌은 직접 구현), Capacitor 7 (Android)

## 실행

```bash
npm ci
npm run dev          # http://localhost:5173  (?debug=1 → FPS 오버레이)
npm run typecheck    # tsc --noEmit
npm test             # 단위 테스트 147개 (코어 65 + 계정/클라우드 52 + 4단계 30)
npm run test:schema  # supabase/schema.sql을 임시 PostgreSQL에서 24개 시나리오로 검증 (Postgres 설치 시)
npm run sim          # 봇 플레이로 난이도/판 길이 측정 (`npm run sim -- 40 max` = 랩 전부 최대)
npm run career       # 봇 커리어: 첫 업그레이드·만렙까지 판 수, 판당 파편
npm run preview &    # :4173
npm run e2e          # 헤드리스 Chromium e2e 77개 (로컬 Playwright 필요), 스크린샷 → e2e-out/
npm run store        # 스토어 자산: 아이콘·피처/프로모 그래픽·스크린샷 8장 (preview 실행 중이어야 함)
npm run build        # dist/
```

Android(로컬, Android SDK + JDK 21 필요):

```bash
npm run build && npx cap sync android && cd android && ./gradlew assembleDebug
```

브랜드 에셋 재생성:

```bash
npm run brand    # tools/make-brand-assets.mjs → assets/*.png (의존성 없음, Node zlib)
npm run assets   # @capacitor/assets → android/app/src/main/res
```

## APK 받는 법 (폰에서 바로)

1. 이 저장소의 **Releases → `latest`** 를 엽니다 (`https://github.com/silkmini9012-bit/prism-rush/releases/tag/latest`).
2. `PrismRush-1.3.0-release.apk` 를 폰에서 다운로드합니다. (versionName은 `package.json`의 version, versionCode는 Actions 실행 번호)
3. 파일을 열고 "출처를 알 수 없는 앱 설치"를 허용합니다.

`main`(그리고 `claude/**` 개발 브랜치)에 푸시할 때마다 GitHub Actions가 서명된 release/debug APK를 빌드해서 `latest` 릴리스를 새로 만듭니다. Actions 실행 결과의 artifact로도 받을 수 있습니다.

> **서명 키.** 저장소 시크릿 `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` 가 있으면 그 키로 서명합니다. 시크릿이 없으면 빌드마다 임시 키를 새로 만듭니다. 이 경우 새 APK를 설치하려면 이전 버전을 먼저 지워야 합니다. 업데이트 설치를 하려면 키를 한 번 만들어 시크릿에 등록하세요.
>
> ```bash
> keytool -genkeypair -keystore prism.jks -alias prism -keyalg RSA -keysize 2048 -validity 10000
> base64 -w0 prism.jks   # → ANDROID_KEYSTORE_BASE64
> ```

웹 버전: https://silkmini9012-bit.github.io/prism-rush/ — `main` 푸시 때 `.github/workflows/pages.yml` 이 GitHub Pages로 배포합니다 (Settings → Pages → Source: GitHub Actions).

## 게임 규칙

| 블록 | 효과 |
| --- | --- |
| NORMAL | 기본 hp 1 |
| TOUGH | 기본 hp 2, 체력이 절반 이하가 되면 금이 감 |
| BOMB | 파괴되면 주변 1칸(8방향)이 폭발하고, 근처 폭탄은 80ms 뒤에 연쇄 폭발 |
| SPLIT | 파괴되면 공이 영구히 +1 (행마다 최대 1개) |
| PRISM | 공이 닿으면 ±14°로 두 개로 갈라짐 (동시에 날아다니는 공은 최대 48개), hp 1 |

- 드래그로 조준합니다. 점선은 첫 반사까지 보여 주고, 블록 중심에서 3° 이내면 조준이 그쪽으로 살짝 붙습니다. 손을 떼면 보유한 공을 모두 발사합니다. 손가락을 바닥선 아래로 내리면 발사를 취소합니다.
- 블록을 하나도 못 부순 턴이 끝나면 보드가 1칸 내려오고 맨 위에 새 행이 생깁니다.
- **압박 시계(설계 판단)**: 위 규칙만 있으면 블록을 계속 부수는 한 보드가 내려오지 않아 판이 끝나지 않습니다(봇이 400턴 넘게 생존). 그래서 블록을 부숴도 N턴마다 강제로 하강시킵니다(N: Lv1=3, Lv2=2, Lv3+=1). 남은 턴은 발사기 왼쪽 ▼ 표시로 보입니다. 보드가 완전히 비면 바로 새 행을 채웁니다.
- 행 5개를 지우면 레벨이 1 오릅니다. 레벨이 오르면 블록 밀도, TOUGH 비율, 특수 블록 비율이 올라가고, NORMAL/TOUGH의 hp에 레벨 배수가 붙습니다(`1..1+2.8·(L-1)`배).
- 점수는 파괴한 블록의 hp 1당 10점 × 콤보입니다. 한 발사 안에서 0.45초 안에 연속으로 부수면 콤보가 1씩 오릅니다(최대 9). 행을 지우면 `50×레벨 + 10×아직 날고 있는 공 수`, 보드를 전부 비우면 500점 보너스가 있습니다.
- 새 행은 시드 생성기로 만듭니다. 시드는 `YYYYMMDD-런번호` 형식입니다. 런 번호를 0으로 고정하면 3단계의 데일리 챌린지가 됩니다.
- 랠리가 길어지면 9초 뒤 2배속, 24초 뒤 자동 회수해서 공이 끼어 게임이 멈추지 않게 합니다.

## 2단계 — 메타 · 데일리 · 바이럴

### 파편(SHARD)과 프리즘 랩 (v1.1.1 경제)
런이 끝나면 `√점수×0.2 + 지운 행×0.3 + 레벨` 개를 받습니다(파편 자석 레벨당 +8%). 홈/재시작으로 중간에 나가도 그 시점까지로 정산합니다. 업그레이드 효과는 `Game` 생성자/`configure()` 옵션(`GameOptions`)으로 주입되고 단위 테스트로 검증합니다.

| 업그레이드 | 단계 | 비용 | 효과 |
| --- | --- | --- | --- |
| 시작 공 | 0~3 | 180 / 250 / 380 | 시작 공 +1 |
| 오버차지 | 0~4 | 220 / 280 / 380 / 480 | 게임 레벨 2·6·10·14 도달마다 데미지 +25% |
| 콤보 유지 | 0~3 | 160 / 230 / 340 | 콤보 창 +0.08초 |
| 특수 블록 | 0~3 | 200 / 260 / 360 | 프리즘 +2.5%p, 폭탄 +1.5%p, 분열 행 확률 +5%p |
| 파편 자석 | 0~4 | 170 / 240 / 340 / 460 | 획득 파편 +8% |
| 두 번째 기회 | 0~1 | 650 | 런당 1회 부활 (아래 세 줄 제거 후 계속) |

랩 전체 비용은 5,580입니다(v1.1.0은 21,950).

**v1.1.1 재조정 근거.** v1.1.0 공식(`floor(score/40)+행×3+레벨×5`)으로는 봇이 판당 800~2,300개를 받아 6판 만에 랩이 다 찼습니다. 점수가 레벨에 따라 초선형으로 늘기 때문입니다(hp 배수 × 콤보). √로 그 증가를 눌렀습니다.

`npm run career`(봇 20 커리어, 매 판 뒤 가장 싼 업그레이드를 구매) 결과:

| 항목 | 결과 |
| --- | --- |
| 첫 업그레이드 | 3~5판 (중앙값 4) |
| 랩 만렙 | 52~60판 (중앙값 55) |
| 1~5판 판당 파편 | 중앙값 54 (17~134) |
| 커리어 전체 판당 파편 | 중앙값 91 |
| 판 길이 (`npm run sim -- 200`, 기본 로드아웃) | 중앙값 227초 (3.8분), p10 171초, p90 286초 |

**오버차지 설계.** 명세의 "+1 데미지"는 런을 끝나지 않게 만들어서(봇 17분) 단계당 +25%로 바꿨습니다. 공마다 누산기를 둬서 결과가 매번 같습니다.

### 오늘의 챌린지
- 시드 = **기기 로컬 날짜 `YYYYMMDD`** (v1.1.1부터. 한국은 자정에 바뀌고, 오전 9시가 아닙니다). 하루 한 번만 기록 도전이 가능하고, 시작하는 순간 시도로 칩니다(나갔다가 다시 하는 식의 재도전 불가). 그 뒤로는 같은 시드로 무제한 **연습**할 수 있고 연습은 기록에 반영되지 않습니다.
- 공정성을 위해 데일리와 연습은 **기본 로드아웃**(업그레이드 없음)으로 진행합니다. 특수 블록 업그레이드가 행 생성을 바꾸기 때문입니다.
- 타이틀 카드: 오늘 기록 여부, 다음 시드까지 남은 시간(1초마다 갱신), 데일리 최고 기록.
- 공유 카드 — 🟦 부순 블록 · 🟪 부순 특수 블록 · 🟥 살아남은 블록 · ⬛ 빈칸, 최근 12행:
  ```
  PRISM RUSH #20261130
  SCORE 12,480 · LV 7 · COMBO x9
  🟦🟦⬛🟪🟦🟥⬛
  …
  https://silkmini9012-bit.github.io/prism-rush/
  ```
  공유 순서: `@capacitor/share` → `navigator.share` → 클립보드 → 카드 미리보기 모달(복사 버튼/수동 선택).

### 스트릭 · 데일리 상자 · 미션
- 하루는 **기기 로컬 자정** 기준입니다(v1.1.1). 챌린지, 스트릭, 상자, 미션, 카운트다운이 모두 같은 경계를 씁니다. 시간대는 호출할 때마다 읽으므로 여행이나 서머타임도 반영됩니다. 3단계 서버 리더보드는 `(dateKey, tz)`를 함께 저장해 UTC로 정규화합니다.
- 스트릭은 앱을 연 날을 셉니다. 하루를 놓치면 주 1회(월요일 시작 주) 보호권으로 이어 줍니다. 이틀 이상 놓치면 1부터 다시 시작하고, 최고 기록은 유지됩니다.
- 상자는 하루 첫 실행에 열립니다. 7일 주기 10 / 15 / 25 / 40 / 60 / 60 / 100입니다(명세 값 6개를 7일에 맞추려고 6일째에 60을 반복).
- 미션은 날짜 시드로 하루 3개를 로컬 생성합니다(서로 다른 종류). 종류는 콤보, 프리즘, 행, 공, 블록, 레벨, 폭탄, 점수입니다. "한 판" 미션은 최고 기록, "누적" 미션은 그날 합계로 셉니다. 런 중에 실시간으로 확인하고, 완료하면 토스트와 함께 보상이 바로 지급됩니다.

### 테마
네온 · 아이스(무료), 선셋(스트릭 3일), 톡식(총 파괴 500), 로열(랩 구매 10회), 골드(데일리 7회). 블록·글로우·파티클·공·배경 색이 모두 팔레트에서 파생되며, 바꾸면 스프라이트를 다시 굽습니다. 설정에서 고릅니다.

### 폴리시
- 콤보 팝업은 슬롯 태그 방식이라 새 팝업이 이전 팝업을 즉시 대체합니다(잔상 없음).
- 한글에는 자간을 줄였습니다(`:lang(ko)`).
- 데스크톱(가로 ≥ 900px, 가로가 더 긴 화면)에서는 보드 양옆 여백에 미션 진행 패널과 이번 판 정보 패널을 둡니다.
- `?debug=1` 오버레이: FPS, 파티클 수, 공 수, 파편, 시드, 모드, 업그레이드 레벨, 남은 부활.

### v1.1.1 다듬기 (플레이테스트 피드백)
| # | 수정 | 검증 |
| --- | --- | --- |
| P0-1 | 오프닝 3행을 7칸 중 5~6칸(71~86%)으로 채우고, 각 행의 빈칸이 이전 행의 빈칸과 겹치지 않게 해서 수직 통로를 없앰 | 단위: 200시드 × 31각도 첫 발사 헛발사 0 · e2e: 실제 첫 드래그로 1개 이상 파괴 |
| P0-2 | LV1~2는 hp1만 (TOUGH·hp 배수는 LV3부터) | 단위: LV2 행 최대 hp 1, LV3 >1 · e2e: LV1 보드 hp1 |
| P0-3 | '이번 판' 패널을 런 통계(지운 행·최대 콤보·최대 보유 공)로 교체, 시드는 `?debug=1`에서만 | e2e(데스크톱, debug 없음) |
| P0-4 | 타이틀 로고 아래에 최고 기록을 크게 표시, 신기록이면 그라디언트 팝·버스트·팡파르 | e2e |
| P0-5 | '공 N개 모으기' 미션은 첫 턴이 끝나기 전까지 0, 이후 최대 보유 공으로 판정 | 단위 + e2e |
| P1-6 | 경제 재조정 (위 표) | 단위 + `npm run career` |
| P1-7 | 날짜 경계를 기기 로컬 자정으로 | 단위(KST 08:00 → 12/01, 23:59 → 00:01 로컬 +1일) · e2e(`Asia/Seoul` 시드) |
| P2-8 | 모든 모달 배경을 딤 + blur(8px)로 통일, 랩 구매 카드 펄스 | e2e(computed style) |
| P2-9 | 공 트레일 16샘플 × 25ms ≈ 0.4초, 반사점도 샘플링 | 단위(≥0.37초) |
| P2-10 | 위험선 오른쪽에 "하강까지 N턴" 표시, 1턴 남으면 빨간 펄스 | e2e |
| P2-11 | 프리즘 분열 시 굴절 플래시(흰 코어 + 스펙트럼 링 + 광선) + 전용 FM 유리음, 90ms 스로틀 | e2e(호출 1회) |

스크린샷(390×844): `docs/v111-1-first-aim.png`, `docs/v111-2-first-shot-trail.png`, `docs/v111-3-gameover.png` — `DOCS_OUT=docs npm run e2e`로 다시 만들 수 있습니다.

### 저장 스키마 (v2)
localStorage 키 `prismrush.v2`. 처음 실행할 때 v1(`prismrush.v1`)의 best/plays/totalDestroyed/settings를 옮겨 오고, v1 키는 백업으로 남겨 둡니다. 모든 필드는 `src/core/save.ts`의 `migrate()`에서 검증·클램프합니다(손상된 값은 기본값으로 대체). 사생활 모드처럼 저장할 수 없는 환경에서는 메모리로만 진행하고 안내 토스트를 띄웁니다.

```ts
{ v: 2, best, totalDestroyed, plays,
  settings: { music, sfx, haptics, theme },
  shards, shardsEarned, upgrades: { startBalls, damage, comboWindow, specialRate, shardGain, revive }, labPurchases,
  streak: { lastDay, current, best, shieldWeek },   // 로컬 day number (v1.1.0 저장분은 UTC 기준이라 전환 시 최대 하루 어긋날 수 있음)
  rewardDay,                                        // 상자를 마지막으로 연 로컬 day
  daily: { records: { "YYYYMMDD": { score, level, combo, card } }, best, count },
  missions: { dateKey, progress: [n,n,n], done: [b,b,b] } }
```

## 3단계 — 계정 · 클라우드 · 리더보드 (v1.2.0)

**원칙:** 서버가 없어도 100% 동작합니다. Supabase 자격증명(`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`)을 넣으면 코드 수정 없이 켜집니다. 켜는 방법은 **[docs/ACCOUNTS.md](docs/ACCOUNTS.md)**(5분 가이드)에 있습니다.

### 어댑터 구조
```
src/platform/auth.ts      AuthProvider { signUpEmail, signInEmail, signInGuest, signOut, getSession,
                                         onAuthChange, updateNickname, deleteAccount }
                          └ LocalAuth (기본): 기기 계정, PBKDF2-SHA256 12만 회 + 16B salt, 게스트는 즉시 생성
src/platform/cloud.ts     CloudProvider { pushProgress, pullProgress, submitRun, fetchLeaderboard, deleteUserData }
                          ├ LocalCloud (기본): 기기 내 진행도와 런 기록, core 규칙으로 검증·랭킹
                          └ QueuedCloud: 오프라인 제출 큐(최대 20건, 순서대로 자동 flush)
src/platform/supabase.ts  SupabaseAuth / SupabaseCloud — backend.ts가 env가 있을 때만 dynamic import
src/platform/backend.ts   env 없음 또는 SDK 로드 실패 → 로컬 폴백 (UI에 "기기 계정" 배지)
src/ui/account.ts         세션 수명주기, 동기화(서버 우선 최댓값 병합 + 로컬 백업 1개), 제출, 리더보드
src/core/verify.ts        점수 검증 규칙 (SQL submit_run과 1:1, 패리티 테스트 있음)
src/core/sync.ts          진행도 병합 · src/core/leaderboard.ts 랭킹
```
Supabase SDK는 별도 청크로 빌드되어 env가 없으면 아예 받지 않습니다.

### 스키마 요약 (`supabase/schema.sql`)
- **테이블**
  - `profiles`: `auth.users`를 참조. 닉네임은 unique, 2~16자.
  - `runs`: mode `daily|casual`, seed, score, level, combo, duration, version, verified.
- **트리거**: 가입(이메일·익명) 시 profile을 자동 생성하고, 닉네임이 겹치면 `-2` 같은 접미사를 붙입니다.
- **RLS**
  - profiles는 본인만 읽고 수정합니다. 공개 정보는 `public_profiles` 뷰의 닉네임·최고점뿐입니다.
  - runs는 본인 행을 `verified=false`로만 insert할 수 있고, select는 verified 행만 됩니다. update/delete 권한은 회수했습니다.
- **뷰**
  - `leaderboard_all`: verified만, 유저별 최고 1개.
  - `leaderboard_weekly`: 최근 7일.
  - `leaderboard_daily`: daily 모드, 최근 2일 창. 클라이언트가 자신의 로컬 날짜 seed로 거릅니다.
- **RPC**
  - `submit_run` (SECURITY DEFINER): 20초 이상, 점수 ≤ 상한, 같은 seed 1회일 때만 `verified=true`.
  - `set_nickname`, `delete_my_account`(cascade).
- **anon key만** 사용하고, service_role 키는 쓰지 않습니다.

### 점수 상한
`1600 · level^2.1 · max(1, 분)^0.3`

`tools/bounds.ts`로 봇 600판(기본/만렙 로드아웃, 조준 오차 5단계)을 돌려 맞췄습니다. 상한을 넘은 판은 0이고, 가장 높은 판도 상한의 44%(약 2.3배 여유)입니다.

### 진행도 병합
best, shards, 누적치, 업그레이드(항목별), 스트릭, 일일 기록, 미션은 모두 **최댓값**을 취하고 서버 사본을 기준으로 합칩니다. 기기 설정(테마, 사운드)은 로컬 값을 유지합니다. 병합 직전에는 로컬 사본을 `prismrush.backup.v1`에 하나 남깁니다.
- 게스트가 가입하면 같은 user id를 유지하므로 기록이 그대로 이어집니다.
- 로그아웃하면 서버에 push한 뒤 기기의 작업 사본을 비웁니다. 다시 로그인하면 서버에서 복원합니다.

### UI
- 타이틀 칩: 👤 닉네임과 배지(기기 계정/클라우드). 누르면 계정 모달이 열립니다.
- 계정 모달: 로그인 / 회원가입(이메일, 비밀번호 8자 이상, 닉네임 2~16자), 게스트 시작.
- 프로필: 닉네임 수정, 총 플레이·최고점·스트릭·랩 요약, 로그아웃, 계정 삭제(확인 단계 있음).
- 🏆 리더보드: 오늘/주간/전체 탭, 내 행 강조, 상위 50명 + 내 순위 앞뒤 3명, 로딩·빈·오프라인 상태 문구.
- 게임오버 카드에 제출 결과를 표시합니다: `#N위 등록`, 20초 미만, 검증 실패, 중복 seed, 오프라인 큐, 연습.

개인정보 처리 초안은 [docs/PRIVACY.md](docs/PRIVACY.md)에 있습니다(수집 항목: 이메일, 닉네임, 점수).

## 4단계 — 출시 품질 (v1.3.0)

스토어 업로드 절차와 체크리스트는 **[docs/STORE.md](docs/STORE.md)**, 스토어 문구는 **[docs/STORE_COPY.md](docs/STORE_COPY.md)**에 있습니다. 스크린샷은 `docs/screenshots/`, 그래픽은 `store/`에 있습니다.

### 첫 경험
- **웰컴 보드:** 첫 판은 고정 시드 `welcome`으로 시작합니다. hp1 3행에 프리즘 1개가 발사기 바로 위에 있고, 모든 열에 블록이 2개 이상이라 빈 통로가 없습니다.
- **튜토리얼 3단계:** 조준 → 발사 → 프리즘. 손가락 위치를 따라 맥동하는 링이 표시되고, 건너뛸 수 있습니다. 끝까지 하면 파편 30개를 주고, 건너뛰면 보상이 없습니다.
- **첫 게임오버:** 0.6초 뒤 '다시'에 포커스가 가고, 배경을 한 번 탭해도 재시작합니다.

### 손맛
- **재질별 타격음:** 일반은 틱, 단단한 블록은 금속성 소리, 프리즘은 FM 유리음입니다.
- **파괴 연출:** 색에 따라 음높이와 파편 수가 달라집니다.
- **PERFECT:** 공 하나로 벽에 닿기 전 블록 3개를 부수면 테두리에 빛이 돌고 60ms 슬로모션이 걸립니다(시뮬 기준 판당 약 1.2회).
- **HUD:** 다음 행 미리보기 띠(설정으로 끌 수 있음), 공 개수는 도트 12개 + ×N으로 표시합니다.
- **자동 품질:** 3초 평균 45fps 미만이면 파티클·글로우 단계를 내립니다. 설정에서 수동으로 고를 수도 있습니다.
- **접근성:** 색약 팔레트 2종(무료), 화면 흔들림 줄이기, 진동 3단계.
- **사운드:** LV4부터 킥, LV7부터 리드 레이어가 들어옵니다. 게임오버 시 음악에 로우패스 필터가 내려가고, 일시정지 시 −8dB로 줄어듭니다.
- **화면 전환:** 180ms 페이드 + 8px 슬라이드, 모달은 0.96→1 스케일입니다.
- **레이아웃:** 가로 모드에서는 '세로로 돌려 주세요'를 띄우고 게임을 일시정지합니다. 360×640에서도 HUD가 겹치지 않습니다.
- **업적 12종**을 프로필에 표시합니다.

### 저장 스키마 v3
키는 `prismrush.v3`이고, v2·v1 데이터도 그대로 불러옵니다. 추가된 필드:
- `tutorialDone`, `tutorialRewarded`: 기존 플레이 기록이 있는 사용자는 튜토리얼을 건너뜁니다.
- `records`: 최대 콤보, 최고 레벨, 프리즘·폭탄 누적, 퍼펙트 횟수.
- `achievements`
- `settings`: `haptics`가 0/1/2 단계가 되었고(기존 불리언에서 변환), `preview`, `quality`, `reduceShake`가 추가되었습니다.

### 스토어 패키징
- **아이콘:** 적응형 아이콘 + 모노크롬(테마) 아이콘을 모든 밀도로 만들었습니다. Play용 512 아이콘도 있습니다.
- **스플래시:** Android 12 SplashScreen API를 사용합니다.
- **그래픽:** 피처 그래픽 1024×500, 프로모션 그래픽 180×120.
- **스크린샷:** 1080×1920 8장.
- **CI:** AAB를 빌드하고, 다음을 자동 검사합니다. APK 8MB 이하, `.so` 0개(64bit·16KB 페이지 요건 충족), targetSdk 35 이상, 위험 권한 없음.
- **법률 페이지:** 개인정보 처리방침과 이용약관을 한/영으로 `/privacy/`, `/terms/` 정적 페이지로 Pages에 배포하고, 설정에서 링크합니다.

## 구조

```
src/core      상태·물리·생성기·조준·메타(meta)·데일리/스트릭/미션(daily)·저장 스키마(save) — 렌더 비의존
src/render    Canvas 2D 렌더러, 스프라이트 베이크, 파티클 풀, 테마 팔레트
src/audio     WebAudio 합성 SFX + BGM 스케줄러
src/ui        DOM 오버레이(허브/랩/상자/부활/공유/설정), progress 컨트롤러, i18n, localStorage I/O
src/platform  Capacitor 추상화(햅틱/공유/상태바/스플래시) + auth/cloud 어댑터(Local/Supabase), KV, PBKDF2
supabase/     schema.sql (+ test/: auth 스텁과 SQL 동작 테스트)
tools/        make-brand-assets.mjs, sim.ts, test-core.ts, e2e.cjs
```

## 로드맵

- **1단계 ✅** 코어 루프, 손맛, 오프라인 Android APK, Pages 웹 빌드.
- **2단계 ✅ (v1.1.0)** 파편과 프리즘 랩, 오늘의 챌린지와 이모지 공유 카드, 스트릭·보호권·데일리 상자, 일일 미션, 테마 6종.
- **2.5단계** 실제 플레이 데이터로 파편 수급과 비용 곡선 재조정, 공 스킨·트레일, 업적, 온라인 리더보드(시드별 점수 제출과 리플레이 검증 — 결정적 코어 덕분에 입력 로그만으로 재현 가능).
- **3단계 ✅ (v1.2.0)** 계정(기기/Supabase), 클라우드 진행도 동기화, 검증된 리더보드(오늘/주간/전체), 오프라인 제출 큐.
- **4단계 ✅ (v1.3.0)** FTUE 튜토리얼과 웰컴 보드, 손맛 심화, 접근성, 자동 품질, 화면 전환, 스토어 자산, AAB.
- **5단계** 고정 업로드 키와 Play App Signing으로 내부 테스트 트랙 배포, 리플레이 기반 서버 재검증(결정적 코어로 입력 로그 재생), 친구 리더보드, iOS.
