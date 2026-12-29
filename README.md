<p align="center">
  <a href="https://gerbzz.github.io/ReplayStrike/"><strong>ReplayStrike website</strong></a>
  &nbsp; · &nbsp; <a href="https://github.com/Gerbzz/ReplayStrike/releases/latest">Windows download</a>
  &nbsp; · &nbsp; <a href="https://gerbzz.github.io/ReplayStrike/#ch-timeline">Gallery</a>
</p>

<p align="center">
  <img src="build/icon.png" alt="ReplayStrike logo" width="144" height="144">
</p>

<h1 align="center">ReplayStrike</h1>

<p align="center">
  <strong>Give your best moments a second look.</strong><br/>
  Gather existing Windows game recordings into a personal Dark-Studio library, trim and style clips non-destructively, detect hype moments offline, and share in seconds.
</p>

<p align="center">
  Tauri 2 + Rust &nbsp; · &nbsp; Windows 10/11 x64 &nbsp; · &nbsp; <a href="package.json">MIT license</a> &nbsp; · &nbsp; <a href="https://github.com/Gerbzz/ReplayStrike/actions/workflows/release-windows.yml">Windows builds</a> &nbsp; · &nbsp; <a href="PROJECT.md">Architecture</a>
</p>

<p align="center">
  <a href="https://gerbzz.github.io/ReplayStrike/"><img src="docs/assets/replaystrike-studio.png" width="100%" alt="ReplayStrike 3-pane Dark-Studio workspace displaying a synthetic clip, waveform timeline, color looks, and share dock" /></a>
</p>

<p align="center">
  <img src="docs/assets/replaystrike-overview.svg" alt="Gather clips automatically, trim and style non-destructively, and share fast to Discord, Streamable, or YouTube." width="100%" />
</p>

## Quick start

1. Download the [latest Windows release](https://github.com/Gerbzz/ReplayStrike/releases/latest) — either the portable archive (`ReplayStrike-windows-x64.zip` with `replaystrike.exe` and bundled FFmpeg/Whisper sidecars) or the per-user installer (`ReplayStrike_0.3.0_x64-setup.exe`).
2. Launch **ReplayStrike**. It automatically checks common Windows clip folders (**NVIDIA ShadowPlay/App**, **NVIDIA Highlights**, **Xbox Game Bar**, **AMD ReLive**, **Medal**, **Outplayed**, and **Videos**) plus any custom folders you add in **Folders & accounts**.
3. Open a clip in the docked stage: press <kbd>I</kbd> / <kbd>O</kbd> to trim, <kbd>M</kbd> to mark a `0.5×` slow-mo peak, pick a color look or aspect framing (`16:9`, `9:16 Crop`, `9:16 Blur fit`, `1:1 Square`), and share directly from the pinned dock.
4. Click **Find hype moments** for local **whisper.cpp** speech transcription + loudness-peak scoring, or select multiple clips (`Ctrl+Click`) to build a **Highlight reel** or **Auto montage**.

> **Non-destructive by design:** Your raw recordings are never modified in place. Saved edits, Discord renders, highlight reels, and auto montages write to `%USERPROFILE%\Videos\ReplayStrike` and appear under **My edits**.

## Inside the workspace

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/assets/replaystrike-hype.png"><img src="docs/assets/replaystrike-hype.png" width="100%" alt="ReplayStrike Hype and Script tab showing local Whisper transcription and ranked moment peaks" /></a>
      <br/><strong>Local hype detection &amp; auto montage</strong><br/>
      Transcribes clips locally with <code>whisper.cpp</code> (141 MB English model stored in <code>%APPDATA%\ReplayStrike\models</code>) and scores both callout phrases and RMS dB loudness jumps. Nothing is uploaded.
    </td>
    <td width="50%" valign="top">
      <a href="docs/assets/replaystrike-framing.png"><img src="docs/assets/replaystrike-framing.png" width="100%" alt="ReplayStrike Theater mode showing 9:16 vertical crop safe-zone guide, Vibrant look, and 0.5x slow-mo indicator" /></a>
      <br/><strong>Looks, aspect framing &amp; 0.5&times; slow-mo</strong><br/>
      Preview <strong>Cinematic</strong>, <strong>Vibrant</strong>, or <strong>Noir</strong> grades, <code>9:16</code> / <code>1:1</code> safe guides, intro titles, music mixing, and half-speed time-warp live before rendering with FFmpeg.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/assets/replaystrike-reel.png"><img src="docs/assets/replaystrike-reel.png" width="100%" alt="ReplayStrike Highlight reel builder modal with ordered clips, color look, aspect framing, opening title, and music bed" /></a>
      <br/><strong>Highlight reels &amp; multi-clip montages</strong><br/>
      Pick multiple clips to reorder and concatenate into a uniform 60fps highlight reel (untrimmed clips contribute their last 15 seconds) or let <strong>Auto montage</strong> stitch the strongest peaks chronologically.
    </td>
    <td width="50%" valign="top">
      <a href="docs/assets/replaystrike-settings.png"><img src="docs/assets/replaystrike-settings.png" width="100%" alt="ReplayStrike Folders and accounts sheet showing auto-detected recorder folders and Windows Credential Manager Streamable login" /></a>
      <br/><strong>Auto-detected sources &amp; fast sharing</strong><br/>
      Compress to <strong>10, 50, or 500 MB</strong> and copy straight to the clipboard for Discord, stream uploads to <strong>Streamable</strong> (password encrypted in Windows Credential Manager), or prepare files for <strong>YouTube</strong>.
    </td>
  </tr>
</table>

*Workspace views above render ReplayStrike's `renderer/` Dark-Studio UI with synthetic FFmpeg clips. For the live isolated Windows native WebView2 compositor capture (`29 December 2026`), see [`assets/screenshots/replaystrike-native-current.png`](assets/screenshots/replaystrike-native-current.png) and [`docs/screenshots/`](docs/screenshots/).*

### Controls & sharing at a glance

| Control / Action | What it does |
| --- | --- |
| **Trim & Transport** | Drag timeline handles or press <kbd>I</kbd> / <kbd>O</kbd>; step ±1 frame with <kbd>,</kbd> / <kbd>.</kbd>; shuttle ±5s with <kbd>J</kbd> / <kbd>L</kbd>; toggle Studio / Library / Theater with <kbd>1</kbd> / <kbd>2</kbd> / <kbd>3</kbd> |
| **Color Look &amp; Framing** | **Cinematic** (grade, vignette, 11% letterbox), **Vibrant**, or **Noir**; **16:9 Landscape**, **9:16 Crop**, **9:16 Blur fit**, or **1:1 Square** |
| **Slow-Mo, Title &amp; Music** | Press <kbd>M</kbd> for a 1.5s half-speed window (`-0.6s` to `+0.9s`), add a 3s intro title overlay, smooth fades, and a mixed background music track |
| **Copy for Discord** | Stream-copies if already under size, or encodes to **10, 50, or 500 MB** (with a corrective pass if needed) and copies the MP4 to the Windows clipboard |
| **Upload to Streamable** | Streams multipart uploads with progress and copies the link (credentials stored in Windows Credential Manager; free-plan limits apply) |
| **Send to YouTube** | Prepares the edited MP4, highlights it in Explorer, and opens YouTube Studio's upload page |

## Rust direction and migration status

- **Target:** Develop a Rust-native replay and highlight application, extending the existing Rust backend and migrating remaining application logic while preserving clip-library, editing, and sharing workflows.
- **Current implementation:** Published `main` uses a Rust/Tauri 2 backend in [`src-tauri/`](src-tauri/) with a zero-framework HTML/CSS/JavaScript Dark-Studio interface in [`renderer/`](renderer/); FFmpeg and `whisper.cpp` ship as native runtime sidecars rather than Rust rewrites.
- **Validation & provenance:** Automated Windows release packaging (`ReplayStrike-windows-x64.zip`, `ReplayStrike_0.3.0_x64-setup.exe`, and `build-manifest.json` SHA-256 digests) is defined in [`.github/workflows/release-windows.yml`](.github/workflows/release-windows.yml). See [capture provenance and limits](docs/NATIVE_UI_PREVIEW.md) for the recorded Oct 2026 isolated WebView2 preview run.

## Development

<details>
<summary><strong>Workspace guide</strong> · Rust Tauri 2 backend &amp; Dark-Studio frontend</summary>

| Path | Responsibility |
| --- | --- |
| [`src-tauri/src/main.rs`](src-tauri/src/main.rs) | App lifecycle, single-instance guard, file-watcher debounce, asset-protocol scoping, and Tauri IPC commands |
| [`src-tauri/src/ffmpeg.rs`](src-tauri/src/ffmpeg.rs) | `ffprobe` inspection, thumbnails, stream-copy fast trims, color/aspect/slow-mo/title/audio-mix filter graphs, target-MB encoding, and 60fps reel concatenation |
| [`src-tauri/src/analyze.rs`](src-tauri/src/analyze.rs) | 16 kHz WAV extraction, RMS dB loudness &amp; onset scoring, local `whisper-cli.exe` transcription, and hype moment ranking |
| [`src-tauri/src/detect.rs`](src-tauri/src/detect.rs) | Windows recorder folder discovery (NVIDIA ShadowPlay registry, Highlights, Game Bar, AMD ReLive, Medal, Outplayed, user folders) |
| [`src-tauri/src/library.rs`](src-tauri/src/library.rs) | Recursive clip scanner (`.mp4`, `.mkv`, `.mov`, `.webm`, `.m4v`, `.avi`), game attribution, and deterministic cache keys |
| [`src-tauri/src/streamable.rs`](src-tauri/src/streamable.rs) | Streaming multipart Streamable upload with byte progress and free-plan limit handling |
| [`src-tauri/src/store.rs`](src-tauri/src/store.rs) | JSON persistence for watched folders, per-clip trims/slow-mo markers, export records, and shared links |
| [`renderer/bridge.js`](renderer/bridge.js) | Narrow `window.replaystrike` IPC boundary wrapping Tauri `invoke`, `listen`, and `convertFileSrc` |
| [`renderer/library-state.js`](renderer/library-state.js) | Pure testable library filtering, frame-accurate timecode math, pane clamping, and deterministic waveform synthesis |
| [`renderer/index.html`](renderer/index.html) / [`renderer/app.css`](renderer/app.css) / [`renderer/app.js`](renderer/app.js) | Resizable 3-pane PWDS Dark-Studio UI, Canvas filmstrip/waveform timeline, live CSS stage preview, and modal sheets |

</details>

<details>
<summary><strong>Build and verify on Windows</strong></summary>

Requires **Rust stable (`x86_64-pc-windows-msvc`)**, **Visual Studio C++ Build Tools**, **WebView2 Runtime**, and **Node.js 20+** (for the Tauri CLI and verification suites).

> **Windows build path note:** Keep the repository at a path without an apostrophe (for example `C:\Dev\ReplayStrike`). Tauri's Windows resource step fails with `RC2135: file not found` when the path contains one, and drive-letter mappings do not work around it.

```powershell
# Install Tauri CLI
npm install

# Fetch bundled ffmpeg, ffprobe, and whisper.cpp sidecars into src-tauri/
powershell -ExecutionPolicy Bypass -File scripts\fetch-binaries.ps1

# Static UI, WCAG AA contrast, workflow, and manifest checks
npm run check

# Branding, library state, and release packaging unit tests
npm test

# Rust unit tests (set TAURI_CONFIG on clean checkouts without pre-fetched sidecars)
$env:TAURI_CONFIG = '{"bundle":{"externalBin":[],"resources":null}}'
cargo test --locked --manifest-path src-tauri/Cargo.toml

# Run desktop dev build or build the per-user NSIS installer
npm run dev
npm run build
```

`npm run icons` regenerates the app icons from `build/icon.png`. To verify a downloaded release archive, compare `Get-FileHash .\ReplayStrike-windows-x64.zip -Algorithm SHA256` against the `sha256` field in `build-manifest.json` from the same GitHub release.

</details>

## Credits and licenses

<p align="center">
  <a href="https://prowebdevsolutions.com"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/branding/PWDS-logo-orange.svg">
    <img src="assets/branding/PWDS-logo.png" alt="PWDS company logo" width="110">
  </picture></a>
</p>
<p align="center"><strong>Published by PWDS</strong></p>

ReplayStrike credits Gerbzz as author in [package.json](package.json) and [Cargo.toml](src-tauri/Cargo.toml); both manifests declare MIT. This checkout has no standalone license file. The app uses Tauri, FFmpeg, and whisper.cpp; their own licenses and distribution obligations apply.

Official Windows x64 builds run on GitHub-hosted runners via [`.github/workflows/release-windows.yml`](.github/workflows/release-windows.yml) with optional Azure Artifact Signing and SHA-256 verification digests in `build-manifest.json`.

### PWDS publisher artwork

The company mark in this repository is the existing [official PWDS logo](https://github.com/Gerbzz/PWDS-Website/blob/main/public/prowebdevsolutions-logo.png), with the [official orange display asset](https://prowebdevsolutions.com/images/prowebdevsolutions-logo-orange.svg) for dark backgrounds. This is PWDS publisher artwork, not a ReplayStrike app logo.
