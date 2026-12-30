# Fork AI Guide — Offline-First & Self-Hosted Readest Fork

> **READ THIS FILE BEFORE MAKING ANY CODE CHANGES OR MERGING UPSTREAM UPDATES.**
> This repository is an **offline-first, self-hosted-capable fork** of [`readest/readest`](https://github.com/readest/readest) licensed under **GNU AGPL-3.0**.

---

## 1. Core Principles (Non-Negotiable Invariants)

1. **Offline-First & Zero Accounts by Default:**
   - The app MUST work 100% locally without any login, account, cloud dependency, or nag prompts.
   - Official `readest.com` servers (`web.readest.com`, `auth-cf.readest.com`, `download.readest.com`, `vbsyxfusjjqdxkjqlysc.supabase.co`, `assets.readest.com`) MUST NEVER be contacted by default.
   - **Option A (Self-Hosted Server — Optional):** The Readest Cloud sync stack (`docker/`, Supabase/PostgREST/MinIO) is kept **strictly as an opt-in Self-Hosted Server** configured manually by the user in *Settings → Integrations → Self-Hosted Server*. When not configured, all login UI, account prompts, and Readest Cloud endpoints stay completely hidden and inactive.
2. **Zero Paywalls & Zero Telemetry:**
   - Every client-side feature (WebDAV, S3, FTP/FTPS, Local Folder Sync, Offline TTS Cache, Audiobookshelf Offline, Anki, LocalSend trusted pairing, Custom Translators/TTS/AI) is **always unlocked** (`FORK_CONFIG.offlineFirstMode === true`).
   - **PostHog**, **Sentry**, and telemetry consent dialogs are **permanently removed/disabled**. Never re-introduce telemetry or analytics SDKs.
   - Official Readest auto-updater (`download.readest.com` / `readest/readest`) MUST stay disabled until configured for this fork's own release repository.
3. **Strict AGPL-3.0 License Hygiene:**
   - **NEVER** add or link against RARLAB's proprietary UnRAR source code (`unrar` Rust crate, `node-unrar-js`, etc.) — its license forbids building a RAR-compatible archiver and is **strictly incompatible with AGPL-3.0**.
   - Comic archive decoding (RAR4, RAR5, CB7, CBT) MUST use **AGPL-compatible** libraries only (e.g., **`libarchive`** under BSD-2-Clause, pure-Rust MIT/Apache crates like `tar` / `sevenz-rust2`, or LGPL-3.0).
   - FTP/FTPS MUST use **AGPL-compatible** libraries (`suppaftp` + `rustls`, MIT/Apache-2.0).

---

## 2. Surgical Removal Manifest (DO NOT Re-Introduce on Upstream Merge)

When merging upstream releases, if a conflict (`modify/delete`) touches any of the items below, **keep our deletion** (unless explicitly re-approved by the fork owner):

### Permanently Removed (Closed SaaS / No Self-Hosting / Billing / Telemetry)
- **Closed Cloud Storage OAuth Providers:**
  - Google Drive (`providers/gdrive/*`, `GoogleDriveForm.tsx`, `app/gdrive-callback`, `com.googleusercontent.apps.*` deep links)
  - Microsoft OneDrive (`providers/onedrive/*`, `OneDriveForm.tsx`, `app/onedrive-callback`, `readest-onedrive` deep links)
  - Dropbox (`providers/dropbox/*`, `DropboxForm.tsx`, `app/dropbox-callback`, `readest-dropbox` deep links)
  - Apple iCloud (`providers/icloud/*`, `ICloudForm.tsx`)
- **Closed SaaS Trackers & PKM Export Services:**
  - Hardcover (`services/hardcover/*`, `app/hardcover/*`, `app/api/hardcover/*`, `HardcoverForm.tsx`)
  - AniList (`services/anilist/*`, `app/anilist-callback/*`, `app/api/anilist/*`, `AniListForm.tsx`)
  - Pagebound (`services/pagebound/*`, `PageboundForm.tsx`)
  - Readwise (`services/readwise/*`, `ReadwiseForm.tsx`)
  - Notion (`services/notion/*`, `app/api/notion/*`, `NotionForm.tsx`)
- **Billing, Plans, Quotas & Store Monetization:**
  - Stripe (`libs/payment/stripe/*`, `app/api/stripe/*`, `NEXT_PUBLIC_STRIPE_*`)
  - Apple & Google IAP (`libs/payment/iap/*`, `app/api/{apple,google}/*`, `workers/iap-reconcile`)
  - Gift Cards (`libs/payment/gift/*`, `app/api/gift/*`)
  - Plan upgrade prompts, "Premium" badges, free-plan device limits, quota paywalls
- **Official Readest-Hosted-Only Services:**
  - Readest Cloud AI weekly credits (`useAICredits`, Readest Cloud AI option in `AIServices`)
  - Official DeepL proxy (`pages/api/deepl/*` built-in auth-gated provider — keep BYOK DeepL via Custom Translators)
  - Discord Rich Presence (`discord_rpc.rs`, `useDiscordPresence.ts`, `utils/discord.ts`)
- **Telemetry & Official Updater:**
  - PostHog (`PHContext.tsx` active init, `TelemetryConsentDialog.tsx`, `NEXT_PUBLIC_DEFAULT_POSTHOG_*`)
  - Sentry (`SENTRY_DSN` reporting)
  - Official Readest updater endpoints (`download.readest.com`, upstream GitHub releases)
  - Official hardcoded Supabase defaults (`NEXT_PUBLIC_DEFAULT_SUPABASE_*`, `auth-cf.readest.com` proxy)

### Explicitly Kept (100% Local, Self-Hosted, Open Protocol, or No-Account Online)
- **Unified Self-Hosted / Local Sync (4 transports):**
  - **Local Folder Sync** *(fork feature)*, **WebDAV** *(unlocked)*, **S3-Compatible** *(unlocked)*, **FTP / FTPS** *(fork feature)*
- **Optional Self-Hosted Server (Option A — OFF by default):**
  - Self-Hosted Readest Cloud (`docker/`), Send to Readest, Share Links, MCP Server, Readest Voice worker, companion plugins (`readest.koplugin`, `readest-calibre-plugin`, `readest-crosspoint-plugin`) — **only active when the user explicitly configures a Self-Hosted Server URL in Settings**.
- **Self-Hosted / Federated Integrations:**
  - **OPDS**, **KOSync**, **Audiobookshelf** *(offline downloads unlocked)*, **BookOrbit**, **Grimmory**, **NeoDB** *(open-source federated/self-hosted)*
- **100% Local / LAN Tools:**
  - **Nearby BookDrop (LocalSend LAN)** *(trusted pairing unlocked)*, **Obsidian** *(local vault)*, **Anki / AnkiDroid** *(unlocked)*, **Local Offline Dictionaries** *(StarDict, MDict, DICT, SLOB, BGL, Yomitan — prominent in Settings + syncable)*
- **No-Account / BYOK Online Features:**
  - **Translators:** Google, Azure/Bing, Yandex + BYOK Custom Translators (DeepL/LLM)
  - **TTS:** System/Native, WebSpeech, Edge TTS (WSS + offline cache unlocked), NeuTTS on-device, BYOK Custom TTS
  - **AI / Reedy / X-Ray:** Local Ollama + BYOK OpenAI-compatible / OpenRouter
  - **Dictionaries:** Online Wikipedia, Wiktionary, Web templates, WordLens
  - **Content & Metadata:** RSS Feeds, Web Browser / Web Novels (Tauri), Metadata Lookup (Google Books / Open Library direct without Readest login)

---

## 3. Centralized Fork Architecture & Subsystems

Keep fork-specific code clearly identifiable to simplify upstream merges:

| Area | Location | Purpose |
| --- | --- | --- |
| **Branding & Fork Flags** | `apps/readest-app/src/fork/branding.ts` | Single source of truth for app name, data subdir, updater state, telemetry disabled flag, and offline-first defaults. Update here once final brand name is chosen. |
| **Self-Hosted Server Config** | `apps/readest-app/src/fork/selfHostedConfig.ts` *(Phase 1)* | Runtime user-configured Self-Hosted Server URL + Anon Key (OFF by default; zero calls to `readest.com`). |
| **Bookshelf Left Sidebar** | `apps/readest-app/src/app/library/components/BookshelfSidebar.tsx` *(Phase 3)* | Moon+ Reader-style scrollable left shelf list showing only the selected shelf's books via `?shelf=<id>`. |
| **Global Notes & Highlights** | `apps/readest-app/src/services/database/` + `src/app/library/components/GlobalNotesView.tsx` *(Phase 3)* | Local Turso SQLite index of all annotations across books with search, exact color filter, and jump-to-CFI (`previewMode`). |
| **Unified Device-Scoped Sync** | `apps/readest-app/src/services/sync/file/` + `providers/{local,ftp,webdav,s3}` *(Phase 4)* | Dedicated sync folder/root per backend, granular category selector, device-scoped files (`devices/<deviceId>/...`) + immutable `blobs/`, deterministic CRDT/LWW + tombstone deletion merge. |
| **Exact Highlight Colors & `.mrexpt`** | `src/utils/mrexpt.ts`, `src/services/annotation/providers/mrexpt.ts`, `HighlightOptions.tsx` *(Phase 2)* | Inline exact `#rrggbb` picker in reader + ARGB color preservation when importing Moon+ Reader `.mrexpt`. |
| **Comics (`CBR`, `CB7`, `CBT`)** | `isComicFormat()` in `src/types/book.ts`, `src-tauri` `libarchive` FFI + LRU disk cache *(Phase 5)* | Reuses `foliate-js/comic-book.js` (`makeComicBook`) for RAR4, RAR5, 7z, TAR with natural sorting, cover, progress, direct page jump, large/solid archive cache, and clear error messages. |

---

## 4. Upstream Synchronization Protocol

Upstream (`readest/readest`) moves very fast (~1,000+ commits/month) with 7 git submodules and SQL migrations.

1. **Branch discipline:**
   - `main` = untouched mirror of `upstream/main` (fast-forward only).
   - `fork/main` = primary development branch of this fork.
2. **Sync by stable release tags only** (e.g., `v0.12.26` → `v0.12.27`), never daily random commits:
   ```bash
   git fetch upstream --tags
   git checkout fork/main
   git merge --no-ff v0.12.XX
   git submodule update --init --recursive
   ```
3. **Conflict resolution rules:**
   - Enable `git config rerere.enabled true` so recurring conflict resolutions are remembered.
   - Any `modify/delete` conflict on a file listed in Section 2 → `git rm <file>` (keep removed).
   - Never let upstream overwrite `apps/readest-app/.env` with official PostHog/Supabase/Stripe keys or `src-tauri/tauri.conf.json` with official `updater.endpoints` / `pubkey` / removed OAuth deep links.
   - Never let upstream re-enable paywalls in `src/utils/access.ts`.
4. **Post-merge verification checklist:**
   - Grep for forbidden official endpoints (`download.readest.com`, `auth-cf.readest.com`, `vbsyxfusjjqdxkjqlysc`, `posthog.init`, `CLOUD_SYNC_REQUIRES_PREMIUM = true`).
   - Run `pnpm lint` and `pnpm test` in `apps/readest-app`.
   - Verify app launches offline with zero login prompts and zero network requests on idle startup.
