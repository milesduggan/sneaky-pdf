# Changelog

## 1.1.0 — 2026-02-25

**New features**

- Added type badges to the extension panel — each artifact row now shows a colored pill (HTML, JSX, MD, SVG, JSON, CSV, CODE/language) so artifacts are distinguishable at a glance.
- Smart title fallback in the extension panel — when an artifact has no title or is labeled "Untitled", the panel previews the first 50 characters of its content in italic, and the PDF download filename follows suit.
- New `code` adapter — syntax-highlighted PDFs for source code files via [highlight.js](https://highlightjs.org/) (GitHub theme). Supported: `.py`, `.ts`, `.js`, `.sql`, `.sh`, `.yml`, `.toml`, `.rs`, `.go`, `.java`, `.c`/`.h`, `.cpp`/`.hpp`, `.cs`, `.rb`, `.php`, `.r`, `.kt`, `.swift`, `.m`, `.txt`.
- Extension now forwards the language hint to the server when converting code artifacts, enabling correct syntax highlighting for languages Claude names explicitly.

**Code quality**

- Removed debug `console.log` noise from the content script — only errors and warnings remain.
- Fixed download filename for "Untitled" artifacts — filename is now derived from the smart title rather than the literal string "Untitled".
- Removed unused `w`/`h` variables from `adaptSvg`.

## 1.0.1 — 2026-02-25

**Bug fixes (Chrome extension)**

- Fixed `Maximum call stack size exceeded` error when converting large artifacts to PDF. The base64 encoding in the service worker was spreading the entire PDF buffer as function arguments to `String.fromCharCode`, which overflows V8's call stack for files above ~65KB. Replaced with a chunked loop (8KB slices).
- Fixed concurrent API polling in the content script. `fetchArtifactsFromApi` is called from both the init and the 1-second interval; if the API response took longer than 1 second, multiple calls would stack up. Added an `isFetching` guard so only one fetch runs at a time.

## 1.0.0 — 2026-02-24

Initial release.

- Local web app at `localhost:3000`
- Supports HTML, JSX, Markdown, SVG, JSON, CSV
- Drag-and-drop, file picker, paste code input
- Auto type detection with manual override
- Font scaling (0.8x–1.5x)
- Document mode (single continuous page) and Slides mode (paginated 16:9)
- Persistent Puppeteer browser instance for fast conversions
- 30-second conversion timeout
- 3-layer error handling with actionable suggestions
- Print style override (disables `@media print` rules)
- Temp file cleanup on startup and shutdown
