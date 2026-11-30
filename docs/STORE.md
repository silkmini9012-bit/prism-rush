# PRISM RUSH — Store packaging (Google Play)

Everything below is generated from code and committed. Regenerate with `npm run store` (needs
`npm run preview` running and a local Playwright) and `npm run brand` + `npm run assets` for icons.

## App identity
| Item | Value |
| --- | --- |
| Package name | `com.silkmini.prismrush` |
| App name | PRISM RUSH |
| Version | `versionName` = `package.json` version (1.4.0), `versionCode` = CI run number (monotonic) |
| minSdk / targetSdk / compileSdk | 23 / **35** / 35 (`android/variables.gradle`) |
| Orientation | portrait only (`screenOrientation="portrait"`), immersive full screen |
| Category | Games → **Arcade** |
| Price | Free · **no ads** · **no in-app purchases** |

## Files
| Asset | Spec | File |
| --- | --- | --- |
| Hi-res icon | 512×512 PNG, 32-bit, full bleed | `store/icon-512.png` |
| Adaptive icon | foreground/background layers, all densities ldpi–xxxhdpi | `android/app/src/main/res/mipmap-*/ic_launcher_{foreground,background}.png` + `mipmap-anydpi-v26/ic_launcher*.xml` |
| Themed (monochrome) icon | Android 13+, 108 dp layer, all densities | `mipmap-*/ic_launcher_monochrome.png` (`<monochrome>` in the adaptive XML) |
| Legacy icons | square + round, all densities | `mipmap-*/ic_launcher.png`, `ic_launcher_round.png` |
| Splash (Android 12+ SplashScreen API) | navy background + centred prism icon (core-splashscreen, API 23+) | `drawable-*/splash_icon.png`, `values/styles.xml` (`windowSplashScreen*`) |
| Legacy splash | port/land, light/night, all densities | `drawable*/splash.png` |
| Feature graphic | 1024×500 PNG | `store/feature-1024x500.png` |
| Promo graphic | 180×120 PNG | `store/promo-180x120.png` |
| Phone screenshots ×10 | 1080×1920 PNG (9:16), Korean headline band | `docs/screenshots/01-one-finger.png` … `10-boss.png` |

Screenshot captions (top copy): 01 한 손가락 · 02 프리즘 분열 · 03 콤보 · 04 데일리 · 05 랩 성장 · 06 리더보드 · 07 업적 · 08 지금 시작 · 09 프리즘 오버드라이브 · 10 보스 코어.
The leaderboard shot uses sample player names seeded into the on-device board.

## Release artefacts (CI → Releases → `latest`)
- `PrismRush-<ver>-release.aab`: **upload this to Play Console**. Play requires app bundles for new apps.
- `PrismRush-<ver>-release.apk`: sideload / testing.
- `PrismRush-<ver>-debug.apk`

Signing: CI uses repository secrets `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD` when present. **Before the first Play upload, create these secrets.** That key becomes your *upload key*, and with **Play App Signing** Google holds the app-signing key. Without secrets each build gets a throwaway key, which is fine for testing but not for Play.

## Policy checklist (verified by CI in the *Store checks* step unless noted)
- [x] Package name `com.silkmini.prismrush`, targetSdk **35** (Play requires 35 for new apps/updates from 2025-08-31).
- [x] **64-bit**: the APK/AAB contains **no native `.so` libraries** (pure WebView + Java/Kotlin), so 64-bit is automatically satisfied. CI asserts zero `.so`.
- [x] **16 KB page size** (Android 15+): only relevant for native libraries; none are shipped (CI asserts).
- [x] **Permissions**: only `INTERNET` (cloud accounts/leaderboard; optional) and `VIBRATE` (haptics), plus the AndroidX-internal `DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`. No dangerous/runtime permissions. CI fails if any dangerous permission appears.
- [x] **No ads**: no ad SDKs. Answer "No" to *Contains ads*.
- [x] No in-app purchases, no gambling, no user-to-user chat. Nicknames are short and moderated by the terms.
- [x] APK ≤ 8 MB (CI asserts).
- [x] Privacy policy URL: https://silkmini9012-bit.github.io/prism-rush/privacy/ (ko/en), Terms: https://silkmini9012-bit.github.io/prism-rush/terms/. Both are linked in Settings.
- [x] Account deletion in-app (Profile → Delete account). Play's *Data deletion* questions are answered by this. For web deletion requests, point to the privacy page contact.
- [ ] Data safety form (manual, Play Console): see answers below.
- [ ] Content rating questionnaire (manual): see `docs/STORE_COPY.md`.
- [ ] Target audience: 13+ recommended (accounts/leaderboard). The game itself is suitable for everyone.

### Data safety answers
| Question | Answer |
| --- | --- |
| Collects or shares user data? | Collects (only when the user creates an account / plays signed in). **Not shared** with third parties. |
| Data types | Personal info → **Email address** (account management) · App activity → **Other user-generated content**: nickname, game scores (app functionality) |
| Encrypted in transit | Yes (HTTPS to Supabase) |
| Users can request deletion | Yes: in-app *Delete account*, immediate |
| Optional? | Yes: guest/offline play needs no data |

## Pre-upload checklist
1. Set the four `ANDROID_*` signing secrets and re-run *Android APK*. Confirm `apksigner verify` shows your certificate.
2. (Optional) Set `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` (see `docs/ACCOUNTS.md`) so the store build has cloud leaderboards.
3. Play Console → Create app → upload `PrismRush-1.4.0-release.aab` to an *Internal testing* track.
4. Store listing: copy from `docs/STORE_COPY.md`; graphics from `store/` and `docs/screenshots/`.
5. Fill Data safety, Content rating, Target audience, Ads ("No"), and App access ("All functionality available without special access").
