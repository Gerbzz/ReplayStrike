# ReplayStrike — Architecture & Release Engineering

**ReplayStrike** is the first-party gameplay clip library, non-destructive highlight editor, local moment detector, and instant sharing studio in the **PWDS Strike** desktop suite (`Gerbzz/ReplayStrike`).

---

## 1. Architecture Overview

ReplayStrike is built on **Tauri 2** (Rust 2021 native backend + WebView2 zero-framework desktop UI) paired with native **FFmpeg** and **whisper.cpp** runtime sidecars:

| Layer | Path | Responsibility |
| --- | --- | --- |
| **Tauri Core & Commands** | `src-tauri/src/main.rs` | Single-instance lifecycle, `%APPDATA%\ReplayStrike` state management, `notify` file-watcher debounce, Tauri asset-protocol directory scoping, and IPC handlers |
| **Recorder Discovery** | `src-tauri/src/detect.rs` | Automatic detection of Windows clip folders (NVIDIA ShadowPlay/App registry & default paths, Xbox Game Bar, AMD ReLive, Medal, Outplayed, user-added folders) |
| **Library Indexer** | `src-tauri/src/library.rs` | Recursive clip discovery (`.mp4`, `.mkv`, `.mov`, `.webm`, `.m4v`, `.avi`), game folder attribution, and deterministic metadata/thumbnail cache keys |
| **FFmpeg Media Engine** | `src-tauri/src/ffmpeg.rs` | `ffprobe` stream inspection, background thumbnail rendering, stream-copy fast trims, color/aspect/slow-mo/title/audio-mix filter graphs, target-MB two-pass rate control, and 60fps multi-clip reel concatenation |
| **Local Hype Detection** | `src-tauri/src/analyze.rs` | Local 16 kHz WAV extraction, RMS dB loudness & onset scoring, offline `whisper-cli.exe` English speech transcription (`ggml-base.en.bin`), callout phrase weighting, and chronological auto-montage selection |
| **Streamable & Clipboard** | `src-tauri/src/streamable.rs` | Streaming multipart uploads with byte-level progress, Windows Credential Manager (`keyring`) password storage, Discord clipboard file copy, and YouTube upload handoff |
| **JSON Persistence** | `src-tauri/src/store.rs` | Atomic JSON key-value persistence for watched folders, per-clip non-destructive trims/slow-mo markers, export provenance, and upload links |
| **IPC Security Bridge** | `renderer/bridge.js` | Narrow `window.replaystrike` surface wrapping Tauri `invoke`, `listen`, and `convertFileSrc` |
| **Pure State & Math** | `renderer/library-state.js` | Testable pure logic for library view recovery, multi-filter clip search/sorting, frame-accurate timecode stepping, pane & stage clamping, real PCM waveform resampling, undo/redo history, and FFmpeg-matched title/fade curves |
| **Studio Workspace UI** | `renderer/index.html`, `renderer/app.css`, `renderer/app.js` | Resizable 3-pane desktop studio interface, HTML5 Canvas filmstrip/waveform timeline, live CSS filter & aspect-mask stage preview, and modal reel/settings/shortcut sheets |

---

## 2. 2026 PWDS Dark-Studio UI Modernization

ReplayStrike implements the **PWDS Strike Dark-Studio** design system (`ui_theme: "pwds-dark-studio"`):

- **Resizable 3-Pane Studio Layout:** Library Navigator (`#sidebar`), Docked Video Stage + Precision Timeline + Clip Bin (`#centerCol`), and Tabbed Inspector + Pinned Share Dock (`#inspector`), switchable across **Studio (`1`)**, **Library (`2`)**, and **Theater (`3`)** modes with persistent splitter sizing and responsive viewport clamping.
- **WCAG AA Dark-Studio Palette:** High-contrast `#0b0d12` / `#111318` / `#181b22` surfaces paired with `#f97316` Strike orange primary accents (`#160902` dark ink) and three-tier accessible typography (`#f1f3f9` primary, `#b2bac9` secondary, `#8e98ac` muted — all verified `>= 4.5:1` on dark studio panels).
- **High-DPI Canvas Filmstrip & Dual-Polarity Waveform:** Asynchronous multi-frame video sampling behind a cached dual-polarity waveform that highlights trimmed regions in Strike orange, `0.5x` time-warp spans in cyan (`#38bdf8`), and Whisper hype peaks in amber (`#fbbf24`).
- **Codec-Resilient Studio Transport:** Play/Pause (`Space`/`K`), `-1f`/`+1f` frame stepping (`,`/`.`), `-5s`/`+5s` shuttle (`J`/`L`), `In`/`Out` trim points (`I`/`O`), `0.5x` slow-mo marker (`M`), loop toggle, `0.5x`–`2x` preview speed, and keyboard-accessible pane splitters. Timeline scrubbing and trim markers remain fully operational even when WebView2 lacks a live codec decoder for a container/stream.

---

## 3. Storage, Privacy & Security Boundaries

- **App Data (`%APPDATA%\ReplayStrike`):** Stores `config.json`, `meta-v2.json`, `thumbs-v2\*.jpg`, `analysis\*.json`, and the on-demand local Whisper speech model (`models\ggml-base.en.bin`).
- **Exports (`%USERPROFILE%\Videos\ReplayStrike`):** Non-destructive edits, Discord size-targeted renders, Highlight Reels, and Auto Montages are written here; original game recordings are never modified in place.
- **Credentials:** Streamable passwords are stored exclusively in the native **Windows Credential Manager** (`service = "ReplayStrike"`), never in plaintext JSON.
- **WebView Hardening:** Strict Content Security Policy (`default-src 'self'`, no external remote scripts) and dynamic Tauri `assetProtocol` directory allowlisting restricted to active clip sources, thumbnails, and exports.

---

## 4. Local Development & QA Verification

### Prerequisites

- **Node.js 20+** (for Tauri CLI and Node test/UI verification suites)
- **Rust stable (`x86_64-pc-windows-msvc`)** + **Visual Studio C++ Build Tools** + **WebView2 Runtime**
- Keep the checkout on a path without an apostrophe (for example `D:\Projects\ReplayStrike`) so the Windows resource compiler (`rc.exe`) succeeds during Tauri bundling.

### Commands

```powershell
# Install Tauri CLI
npm install

# Fetch bundled FFmpeg, FFprobe, and whisper.cpp binaries into src-tauri/
powershell -ExecutionPolicy Bypass -File scripts\fetch-binaries.ps1

# Run UI static verification (JS syntax, DOM ID wiring, asset checks, WCAG contrast, manifest sync)
npm run check

# Run Node unit & regression tests (branding, library state, release metadata)
npm test

# Validate Rust manifest / run Rust unit tests
cargo metadata --no-deps --manifest-path src-tauri/Cargo.toml
cargo test --locked --manifest-path src-tauri/Cargo.toml

# Launch live desktop development session
npm run dev
```

---

## 5. Windows Release Packaging

Automated Windows x64 builds are defined in [`.github/workflows/release-windows.yml`](.github/workflows/release-windows.yml) and indexed by [`strike-app.json`](strike-app.json) for **PWDS Strike Launcher** discovery:

- **Triggers:** Manual `workflow_dispatch` and version tags matching `v*` (for example `v0.3.0`).
- **Portable Archive (`ReplayStrike-windows-x64.zip`):** Top-level `replaystrike.exe` packaged alongside `ffmpeg.exe`, `ffprobe.exe`, `whisper\whisper-cli.exe` (+ `whisper.dll` / `ggml*.dll`), `strike-app.json`, `PROJECT.md`, `README.md`, and `build-manifest.json`.
- **Installer (`ReplayStrike_<version>_x64-setup.exe`):** Per-user Windows x64 NSIS installer produced by Tauri bundler.
- **Release Manifest (`build-manifest.json`):** Records package `version`, git `commit`, `binary_name` (`replaystrike.exe`), archive `sha256` + byte size, and individual SHA-256 digests for every bundled binary.
