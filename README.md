<p align="center">
  <img src="apps/readest-app/public/icon.png" alt="Redmo Logo" width="128" height="128" />
</p>

<h1 align="center">Redmo</h1>

<p align="center">
  <strong>Offline-first eBook, PDF, Manga &amp; Comic Reader</strong><br/>
  An independent, privacy-focused fork of <a href="https://github.com/readest/readest">Readest</a> licensed under <strong>GNU AGPL-3.0</strong>.
</p>

<p align="center">
  <em>Leitor offline-first de livros, PDFs, mangás e HQs — fork independente e focado em privacidade baseado no <a href="https://github.com/readest/readest">Readest</a> (GNU AGPL-3.0).</em>
</p>

---

## About this Fork / Sobre este Fork

**Redmo** is an independent fork of [Readest](https://github.com/readest/readest) (originally created by Bilingify LLC). It preserves Readest's rich reading engine (`foliate-js` + Tauri) while shifting the architecture to a **100% offline-first, self-hosted-capable** experience with no mandatory accounts, no paywalls, and no telemetry.

**Redmo** é um fork independente do [Readest](https://github.com/readest/readest) (originalmente criado pela Bilingify LLC). Ele mantém o poderoso motor de leitura do Readest (`foliate-js` + Tauri), trazendo uma proposta **100% offline-first e com sincronização própria**, sem login obrigatório, sem paywalls e sem telemetria.

---

## Key Features & Fork Enhancements / Principais Recursos e Melhorias

- **Offline-First & Zero Telemetry:** No forced login, no subscription locks, and no analytics/tracking (PostHog/Sentry disabled).
- **Device-Scoped Local & Remote Sync:**
  - Sync via **Local Folder**, **WebDAV**, **S3-Compatible Storage**, **FTP / FTPS**, **Obsidian**, or an optional **Self-Hosted Readest** server.
  - Each device writes to its own isolated `devices/<deviceId>/` directory with incremental per-book sync, configurable **Merge / Replace** mode, **Conflict Resolution** (*Merge / Keep Newest / Keep Oldest*), and granular category selection available **before connecting**.
  - Non-blocking background sync with a subtle progress pill so you can keep browsing and reading uninterrupted.
- **Custom Bookshelves & Resizable Sidebar:**
  - Create, reorder, and customize independent bookshelves with per-shelf **Grid / List / Masonry / Carousel** layouts, grouping, and sorting.
  - Resizable & pinnable sidebar on both Desktop and Mobile (down to icon-only mode on mobile) with right-click / long-press shelf actions.
- **Tailored Experience for Books (Moon+ Reader style) & Comics/Manga (CDisplayEx style):**
  - Customizable **3×3 Tap Zones** with dropdown selectors.
  - **Scroll by Format** and **Layout by Format** multi-format rule groups (e.g., configure `CBZ`, `CBR`, `CB7`, `CBT` together) with per-rule Enable/Disable toggles.
  - Quick comic controls: **Seamless Scroll**, **Panel View**, **Single / Auto Double Page**, **Zoom**, **Contrast**, **Margin Trimming**, and **Split Wide Pages**.
- **Redesigned Settings & Visual Comfort:**
  - Separate **App Interface Font** (`uiFont`) and **Book Fonts** (including **Monospace**).
  - **Blue Light Filter**, **Content Brightness**, **Content Contrast**, **Saturation / Grayscale (B&W)**, **Dim Images in Dark Mode**, **Apply Theme to PDFs**, **E-Ink Mode**, **Custom CSS**, and **JSON Import/Export** for both themes and settings.
- **Fast Notes & Background Warmup:**
  - Pre-warms the global notes index and reader engine in the background while idle for instant Notes opening and faster book loading.
- **Automatic GitHub Releases Updater:**
  - Built-in updater for **Android (APK)**, **Windows (EXE/MSI)**, and **Linux (AppImage/DEB)** with configurable GitHub repository in **About → ⋮** and **Settings → Behavior → Update**.

---

## Supported Formats / Formatos Suportados

- **eBooks:** `EPUB`, `MOBI`, `AZW`, `AZW3`, `FB2`, `FBZ`, `TXT`, `MD`, `HTML`, `DOCX`, `RTF`
- **Comics & Manga:** `CBZ`, `CBR`, `CB7`, `CBT`
- **Documents & Audio:** `PDF`, `M4B` (Audiobooks)

---

## Building from Source / Compilando do Código-Fonte

### Prerequisites
- Node.js 22+ & `pnpm` 11+
- Rust stable toolchain (and Android SDK/NDK for Android APK builds)

### Commands
```bash
# Install dependencies
pnpm install

# Prepare PDF.js assets
pnpm --filter @readest/readest-app setup-pdfjs

# Run Desktop dev with Hot Reload
pnpm --filter @readest/readest-app tauri dev

# Build Desktop release (Windows / Linux)
pnpm --filter @readest/readest-app tauri build

# Build Android APK (arm64)
pnpm --filter @readest/readest-app tauri android build --apk -t aarch64
```

### Automated Releases (GitHub Actions)
Push a version tag `v*` (e.g. `git tag v1.0.0 && git push origin v1.0.0`) to trigger [`.github/workflows/fork-build.yml`](.github/workflows/fork-build.yml), which automatically builds **Windows (`.exe`)**, **Linux (`.AppImage` & `.deb`)**, and **Android (`.apk`)** and publishes a GitHub Release.

---

## License & Attribution / Licença e Créditos

This project is licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)** — see the [LICENSE](LICENSE) file for full details.

- **Original Project:** [Readest](https://github.com/readest/readest) — © Bilingify LLC and Readest contributors.
- **Fork Modifications:** Redmo contributors (`Elanio-Bros/Redmo`).
- Redmo is an independent community fork and is not affiliated with or endorsed by Bilingify LLC.
