# Fork Rules (Offline-First & Self-Hosted)

Read [`FORK_AI_GUIDE.md`](../../../../FORK_AI_GUIDE.md) at the repository root before making architectural changes or merging upstream releases.

## Hard Invariants

1. **Zero accounts by default:** Never require or prompt for login/account creation on startup, in the library, in the reader, or in sync menus. Option A keeps Readest Cloud **strictly** as an optional Self-Hosted Server manually configured by the user in Settings (never pointing to `readest.com` or `vbsyxfusjjqdxkjqlysc.supabase.co`).
2. **Zero paywalls:** Never gate local or self-hosted features (WebDAV, S3, FTP/FTPS, Local Folder Sync, Offline TTS, Audiobookshelf offline, Anki, LocalSend pairing, Custom Translators/TTS/AI) behind plans, subscriptions, or purchases.
3. **Zero telemetry & official updater:** Never re-enable PostHog, Sentry, `TelemetryConsentDialog`, or `download.readest.com` / `readest/readest` auto-updater endpoints.
4. **No closed-SaaS integrations:** Do not re-introduce Google Drive, OneDrive, Dropbox, iCloud, Hardcover, AniList, Pagebound, Readwise, Notion, Stripe/IAP/Gift billing, Readest Cloud AI credits, official DeepL proxy, or Discord Rich Presence.
5. **AGPL-3.0 strict compliance:** Never add RARLAB's proprietary UnRAR (`unrar` crate, `node-unrar-js`, etc.). Use only AGPL-compatible libraries (e.g., `libarchive` BSD-2-Clause, `suppaftp` MIT/Apache-2.0).
6. **Centralized branding:** Keep app name, data subdir, and fork flags in `src/fork/branding.ts`.
7. **Upstream merges:** Sync only by upstream release tags onto `fork/main`; resolve `modify/delete` conflicts on intentionally removed modules by keeping them deleted.
