# PRISM RUSH (프리즘 러시)

한 손가락으로 조준해 공을 쏘아, 내려오는 네온 유리 프리즘 벽을 부수는 아케이드 게임입니다. 한 판은 2~3분이고, 죽으면 바로 다시 시작합니다. 세로 화면 전용이며 완전히 오프라인으로 동작합니다. 이미지와 사운드 파일은 하나도 없고, 그래픽과 소리는 모두 코드로 만듭니다.

- 패키지 ID: `com.silkmini.prismrush`
- 스택: Vite + TypeScript(strict) + Canvas 2D (물리/충돌은 직접 구현), Capacitor 7 (Android)

## 실행

```bash
npm ci
npm run dev          # http://localhost:5173  (?debug=1 → FPS 오버레이)
npm run typecheck    # tsc --noEmit
npm test             # 코어 규칙 테스트 (프리즘 분열, 폭탄 연쇄, 하강, 게임오버, 콤보, 시드 결정성)
npm run sim          # 봇 플레이로 난이도/판 길이 측정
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
2. `PrismRush-1.0.N-release.apk` 를 폰에서 다운로드합니다.
3. 파일을 열고 "출처를 알 수 없는 앱 설치"를 허용합니다.

`main`(그리고 `claude/**` 개발 브랜치)에 푸시할 때마다 GitHub Actions가 서명된 release/debug APK를 빌드해서 `latest` 릴리스를 새로 만듭니다. Actions 실행 결과의 artifact로도 받을 수 있습니다.

> **서명 키.** 저장소 시크릿 `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` 가 있으면 그 키로 서명합니다. 시크릿이 없으면 빌드마다 임시 키를 새로 만듭니다. 이 경우 새 APK를 설치하려면 이전 버전을 먼저 지워야 합니다. 업데이트 설치를 하려면 키를 한 번 만들어 시크릿에 등록하세요.
>
> ```bash
> keytool -genkeypair -keystore prism.jks -alias prism -keyalg RSA -keysize 2048 -validity 10000
> base64 -w0 prism.jks   # → ANDROID_KEYSTORE_BASE64
> ```

웹 버전은 `main` 푸시 때 `.github/workflows/pages.yml` 이 GitHub Pages로 배포합니다 (Settings → Pages → Source: GitHub Actions).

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

## 구조

```
src/core      상태·물리·생성기·조준 (렌더 비의존, Node에서 테스트/시뮬)
src/render    Canvas 2D 렌더러, 스프라이트 베이크, 파티클 풀
src/audio     WebAudio 합성 SFX + BGM 스케줄러
src/ui        DOM 오버레이(타이틀/일시정지/게임오버/설정), i18n, 저장
src/platform  Capacitor 추상화 (햅틱/공유/상태바/스플래시)
tools/        make-brand-assets.mjs, sim.ts, test-core.ts
```

## 로드맵

- **1단계 (현재)**: 코어 루프, 손맛, 오프라인 Android APK, Pages 웹 빌드.
- **2단계, 메타 성장 + 리더보드**: 공 스킨/트레일, 영구 업그레이드(시작 공 수, 콤보 창), 미션/업적, 온라인 리더보드(시드별 점수 제출과 리플레이 검증).
- **3단계, 계정/클라우드/스토어**: 데일리 챌린지(고정 시드), 계정과 클라우드 세이브, Play Store 패키징(AAB, Play App Signing, 스토어 에셋), iOS.
