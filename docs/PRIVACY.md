# PRISM RUSH — Privacy notice (DRAFT)

_Draft for v1.2.0. Have it reviewed before a store release._

## What we collect
| Data | When | Why |
| --- | --- | --- |
| **Email address** | Only if you create an account | Sign-in and account recovery |
| **Nickname** | Account or guest profile | Shown on leaderboards |
| **Scores & run stats** (score, level, max combo, run duration, seed, app version, time) | When a run ends while signed in | Leaderboards and anti-cheat verification |
| **Game progress** (best score, shards, upgrades, streak, theme, daily records, missions) | While signed in | Sync across devices |

Passwords are never stored by us in readable form. In cloud mode they are handled by our auth provider
(Supabase). In device mode they are stored only on your device as a salted PBKDF2-SHA256 hash
(120,000 iterations).

We do **not** collect your location, contacts, advertising IDs, device identifiers or analytics. The
app contains no ads or third-party trackers.

## Where it lives
- **Device mode** (default): everything stays in your browser/app storage on this device.
- **Cloud mode**: account data is stored in a Supabase project (PostgreSQL) operated for PRISM RUSH.
  Access is restricted by row-level security. Only your **nickname and best scores** are public
  (on leaderboards). Email, progress and unverified runs are visible only to you.

## Your choices
- Play as a guest without an email.
- Change your nickname at any time (Profile).
- **Delete your account** in Profile → *Delete account*. This removes your account, profile, runs
  and synced progress immediately. In device mode it removes them from this device.
- Signing out clears the progress copy on this device (it remains in your account).

## Retention
Account data is kept until you delete the account. Unverified runs may be pruned at any time.

## Children
PRISM RUSH is a general-audience game. Accounts are optional, and guests can play without providing any
personal data.

## Contact
Questions or deletion requests: open an issue on the project repository, or use the contact listed on the store page.
