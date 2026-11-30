# Turning on cloud accounts & leaderboards (≈5 minutes)

PRISM RUSH runs fully offline with **device accounts** (badge "기기 계정 / Device account"). When two
build-time variables are present it switches to **Supabase** automatically. No code changes are needed.

| Variable | Where to find it |
| --- | --- |
| `VITE_SUPABASE_URL` | Supabase → Project Settings → API → *Project URL* |
| `VITE_SUPABASE_ANON_KEY` | Supabase → Project Settings → API → *anon public* key |

> Use the **anon** key only. It is meant to be public, because every rule is enforced in SQL by RLS and
> `SECURITY DEFINER` RPCs. **Never** put the `service_role` key in the app, in GitHub Secrets used by
> these workflows, or anywhere else client-side.

## 1. Create the project (1 min)
1. Sign in at <https://supabase.com> → **New project**. Pick a name, a strong DB password and a region near your players.
2. Wait until the project is ready.

## 2. Run the schema (1 min)
1. **SQL Editor → New query**.
2. Paste the whole of [`supabase/schema.sql`](../supabase/schema.sql) and press **Run**.
   It is idempotent, so you can re-run it after updates. This creates `profiles`, `runs`, RLS policies, the
   `leaderboard_daily/weekly/all` views and the RPCs `submit_run`, `set_nickname` and `delete_my_account`.

## 3. Auth settings (1 min)
**Authentication → Providers / Sign In**:
- **Email**: enabled. For a frictionless first launch, turn **Confirm email** *off*. If you keep it on,
  players have to click the email link before signing in, and the app tells them so.
- **Anonymous sign-ins**: **enable**. This is what "게스트 시작 / Play as guest" uses. A guest who later signs up
  keeps the same user id, so their runs and progress carry over.

## 4. Copy the keys into GitHub Secrets (1 min)
Repository → **Settings → Secrets and variables → Actions → New repository secret**:
- `VITE_SUPABASE_URL` = Project URL
- `VITE_SUPABASE_ANON_KEY` = anon public key

## 5. Redeploy (1 min)
- **Web**: Actions → *Web (GitHub Pages)* → **Run workflow** (or push to `main`).
- **Android**: Actions → *Android APK* → **Run workflow**. The new `latest` release APK talks to Supabase.

The account chip on the title screen now shows **Cloud** instead of **Device account**.

## Local development against Supabase
```bash
cp .env.example .env.local   # fill both values
npm run dev
```

## How it behaves
- **No/invalid config, or offline at first boot** → falls back to device accounts. The game is never blocked.
- **Offline later** → finished runs are queued (max 20) and submitted automatically when the
  connection returns (`online` event, next launch, or next successful submit).
- **Progress sync**: on sign-in the server copy is merged with the device copy. Every counter, upgrade
  level and streak takes the maximum of the two, and the server copy is the base. Before each merge one local backup is
  kept (`prismrush.backup.v1`).
- **Verification** (`submit_run`): ≥20 s of play, score ≤ `1600 · level^2.1 · max(1, minutes)^0.3`,
  one verified run per seed per player. Only verified runs appear on leaderboards. The same rule runs
  in `src/core/verify.ts` for device mode, and `tools/test-schema.sh` checks parity.

## Checking the schema locally
`npm run test:schema` spins up a throwaway PostgreSQL (if installed), applies a small stub of
Supabase's `auth` schema plus `schema.sql`, and runs 24 behavioural checks covering RLS forgery attempts, cap
boundaries, duplicate seeds, view contents and cascading account deletion. CI runs it on every push.
