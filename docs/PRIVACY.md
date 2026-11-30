# PRISM RUSH — Privacy Policy

_Last updated: 2026-11-30 · Applies to PRISM RUSH 1.4.0 and later (web and Android)._

## Summary
PRISM RUSH has **no ads, no analytics and no third-party trackers**. You can play completely offline without giving us anything.

## What we collect
| Data | When | Why |
| --- | --- | --- |
| **Email address** | Only if you create an account | Sign-in and account recovery |
| **Nickname** | Account or guest profile | Shown on leaderboards |
| **Scores & run stats** (score, level, max combo, duration, seed, app version, time) | When a run ends while signed in | Leaderboards and anti-cheat verification |
| **Game progress** (best score, shards, upgrades, streak, theme, daily records, missions, achievements, lifetime prism splits, purchased ball skins) | While signed in | Sync across devices |

Passwords are never stored in readable form. In cloud mode they are handled by our authentication provider (Supabase). In device mode they are stored only on your device as a salted PBKDF2-SHA256 hash (120,000 iterations).

We do **not** collect location, contacts, photos, advertising IDs, device identifiers, crash analytics or usage analytics.

## Where it is stored
- **Device mode (default):** everything stays in your browser/app storage on this device.
- **Stored on this device only, never sent to us:** your settings — sound, vibration, graphics quality, reduced shake, next-row preview, colour theme selection on this device and the **selected ball skin** — plus which one-time tips you have already seen. (Version 1.4.0 adds the selected ball skin to these on-device settings; it is not uploaded, even when you are signed in.)
- **Cloud mode:** account data is stored in a Supabase (PostgreSQL) project operated for PRISM RUSH. Access is restricted by row-level security. Only your **nickname and best scores** are public (on leaderboards). Your email, progress and unverified runs are visible only to you.

## Permissions (Android)
- `INTERNET`: only for cloud accounts and leaderboards. The game works offline.
- `VIBRATE`: haptic feedback. You can turn it off in Settings.

The app requests no dangerous (runtime) permissions.

## Your choices
- Play as a guest without an email.
- Change your nickname at any time (Profile).
- **Delete your account** in Profile → *Delete account*. This immediately removes your account, profile, runs and synced progress. In device mode it removes them from this device.
- Signing out clears the progress copy on this device. It remains in your account.

## Retention
Account data is kept until you delete the account. Unverified runs may be pruned at any time.

## Children
PRISM RUSH is a general-audience game with no ads or purchases. Accounts are optional, and guests can play without providing personal data.

## Changes
If this policy changes, we will update the date above and note the change in the release notes.

## Contact
Questions or deletion requests: open an issue at https://github.com/silkmini9012-bit/prism-rush/issues
