# PRISM RUSH (프리즘 러시)

한 손가락으로 조준해 공을 쏘아, 내려오는 네온 유리 프리즘 벽을 부수는 아케이드 게임입니다. 한 판은 2~3분이고, 죽으면 바로 다시 시작합니다. 세로 화면 전용이며 완전히 오프라인으로 동작합니다. 이미지와 사운드 파일은 하나도 없고, 그래픽과 소리는 모두 코드로 만듭니다.

- 패키지 ID: `com.silkmini.prismrush`
- 스택: Vite + TypeScript(strict) + Canvas 2D (물리/충돌은 직접 구현), Capacitor 7 (Android)

## 실행

```bash
npm ci
npm run dev          # http://localhost:5173  (?debug=1 → FPS 오버레이)
npm run typecheck    # tsc --noEmit
npm test             # 코어 단위 테스트 50개 (규칙 15 + 메타/데일리/스트릭/미션/공유/저장 35)
npm run sim          # 봇 플레이로 난이도/판 길이 측정 (`npm run sim -- 40 max` = 랩 전부 최대)
npm run preview &    # :4173
npm run e2e          # 헤드리스 Chromium e2e (로컬 Playwright 필요), 스크린샷 → e2e-out/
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
2. `PrismRush-1.1.0-release.apk` 를 폰에서 다운로드합니다. (versionName은 `package.json`의 version, versionCode는 Actions 실행 번호)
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

### 파편(SHARD)과 프리즘 랩
런이 끝나면 `floor(score/40) + 지운 행×3 + 레벨×5` 개를 받습니다(파편 자석 레벨당 +8%). 홈/재시작으로 중간에 나가도 그 시점까지로 정산합니다. 업그레이드 효과는 `Game` 생성자/`configure()` 옵션(`GameOptions`)으로 주입되고 단위 테스트로 검증합니다.

| 업그레이드 | 단계 | 비용 | 효과 |
| --- | --- | --- | --- |
| 시작 공 | 0~3 | 120 / 400 / 1200 | 시작 공 +1 |
| 오버차지 | 0~4 | 250 / 700 / 1800 / 4000 | 게임 레벨 2·6·10·14 도달마다 데미지 +25% (아래 참고) |
| 콤보 유지 | 0~3 | 150 / 450 / 1100 | 콤보 창 +0.08초 |
| 특수 블록 | 0~3 | 200 / 600 / 1500 | 프리즘 +2.5%p, 폭탄 +1.5%p, 분열 행 확률 +5%p |
| 파편 자석 | 0~4 | 180 / 500 / 1200 / 2600 | 획득 파편 +8% |
| 두 번째 기회 | 0~1 | 5000 | 런당 1회 부활 (아래 세 줄 제거 후 계속) |

**설계 판단 — 오버차지.** 명세대로 "+1 데미지"로 구현해 시뮬레이션하자 레벨 2부터 모든 블록의 실질 hp가 절반이 되어 런이 끝나지 않았습니다(봇 중앙값 17분, 레벨 35). 그래서 단계당 +25%로 바꾸고, 공마다 누산기를 둬서 4번 칠 때마다 +1을 결정적으로 지급합니다. 모든 업그레이드를 최대로 올렸을 때(부활 제외) 봇 기준 중앙값은 274초(기본 184초), 평균 레벨은 10.7(기본 6.3)입니다.

**파편 수급(관찰).** 공식은 명세 그대로입니다. 봇(평균 점수 약 2.8만)은 판당 약 800개를 받아 "첫 판 30~80" 예상보다 많습니다. 실제 초보 점수 분포를 보고 2.5단계에서 다시 맞출 항목입니다.

### 오늘의 챌린지
- 시드 = **UTC 날짜 `YYYYMMDD`**. 하루 한 번만 기록 도전이 가능하고, 시작하는 순간 시도로 칩니다(나갔다가 다시 하는 식의 재도전 불가). 그 뒤로는 같은 시드로 무제한 **연습**할 수 있고 연습은 기록에 반영되지 않습니다.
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
- 하루는 어디서나 **UTC 기준**입니다(챌린지, 스트릭, 상자, 카운트다운이 같은 경계를 씁니다).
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

### 저장 스키마 (v2)
localStorage 키 `prismrush.v2`. 처음 실행할 때 v1(`prismrush.v1`)의 best/plays/totalDestroyed/settings를 옮겨 오고, v1 키는 백업으로 남겨 둡니다. 모든 필드는 `src/core/save.ts`의 `migrate()`에서 검증·클램프합니다(손상된 값은 기본값으로 대체). 사생활 모드처럼 저장할 수 없는 환경에서는 메모리로만 진행하고 안내 토스트를 띄웁니다.

```ts
{ v: 2, best, totalDestroyed, plays,
  settings: { music, sfx, haptics, theme },
  shards, shardsEarned, upgrades: { startBalls, damage, comboWindow, specialRate, shardGain, revive }, labPurchases,
  streak: { lastDay, current, best, shieldWeek },   // UTC day numbers
  rewardDay,                                        // 상자를 마지막으로 연 UTC day
  daily: { records: { "YYYYMMDD": { score, level, combo, card } }, best, count },
  missions: { dateKey, progress: [n,n,n], done: [b,b,b] } }
```

## 구조

```
src/core      상태·물리·생성기·조준·메타(meta)·데일리/스트릭/미션(daily)·저장 스키마(save) — 렌더 비의존
src/render    Canvas 2D 렌더러, 스프라이트 베이크, 파티클 풀, 테마 팔레트
src/audio     WebAudio 합성 SFX + BGM 스케줄러
src/ui        DOM 오버레이(허브/랩/상자/부활/공유/설정), progress 컨트롤러, i18n, localStorage I/O
src/platform  Capacitor 추상화 (햅틱/공유/상태바/스플래시)
tools/        make-brand-assets.mjs, sim.ts, test-core.ts, e2e.cjs
```

## 로드맵

- **1단계 ✅** 코어 루프, 손맛, 오프라인 Android APK, Pages 웹 빌드.
- **2단계 ✅ (v1.1.0)** 파편과 프리즘 랩, 오늘의 챌린지와 이모지 공유 카드, 스트릭·보호권·데일리 상자, 일일 미션, 테마 6종.
- **2.5단계** 실제 플레이 데이터로 파편 수급과 비용 곡선 재조정, 공 스킨·트레일, 업적, 온라인 리더보드(시드별 점수 제출과 리플레이 검증 — 결정적 코어 덕분에 입력 로그만으로 재현 가능).
- **3단계** 계정과 클라우드 세이브(v2 스키마를 그대로 동기화), Play Store 패키징(AAB, Play App Signing, 스토어 에셋), iOS.
