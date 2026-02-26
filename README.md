# ConvertPDF

Local web app for converting files to PDF. Drop a file, paste code, tweak settings, get a PDF.

## Quick Start

```bash
npm install
npm start
```

Open [http://localhost:3000](http://localhost:3000). Close the terminal when done.

## Supported File Types

| Type | Extension | How it works |
|---|---|---|
| HTML | `.html`, `.htm` | Loaded directly with asset resolution |
| JSX | `.jsx`, `.tsx` | Bundled with esbuild, rendered with React 17 |
| Markdown | `.md` | Parsed with markdown-it, styled typography |
| SVG | `.svg` | Wrapped in HTML shell |
| JSON | `.json` | Pretty-printed with syntax highlighting |
| CSV | `.csv` | Parsed into styled HTML table |
| Code | `.py` `.ts` `.js` `.sql` `.sh` `.yml` `.toml` `.rs` `.go` `.java` `.c` `.cpp` `.cs` `.rb` `.php` `.r` `.kt` `.swift` `.txt` + more | Syntax-highlighted via highlight.js (GitHub theme) |

## Input Methods

- **Drag & drop** a file onto the drop zone
- **Browse** — click the drop zone to open a file picker
- **Paste code** — switch to the Paste tab and paste raw content

## Settings

| Setting | Default | Range | Description |
|---|---|---|---|
| Font Scale | 1.0x | 0.8–1.5x | Scale all text up or down |
| Page Width | 1100px | 400–2000px | PDF page width |
| Mode | Document | Document / Slides | Document = single continuous page. Slides = paginated 16:9 pages |

## How It Works

1. File or pasted content is auto-detected by type (with manual override)
2. An adapter converts the content to a self-contained HTML file
3. Puppeteer renders the HTML in headless Chrome
4. Font scaling and print-style overrides are applied
5. PDF is generated and sent back for download

## Chrome Extension

The `extension/` folder contains a Manifest V3 Chrome extension that adds a floating **ConvertPDF** panel to claude.ai. It detects artifacts in the current conversation and lets you download any of them as a PDF with one click.

**Setup**

1. Start the local server (`npm start`)
2. Go to `chrome://extensions`, enable Developer mode
3. Click **Load unpacked** and select the `extension/` folder

**How it works**

- A content script (`content-claude.js`) runs on `claude.ai` and detects artifacts via the conversation API
- Each artifact gets a **PDF** button in the floating panel
- Clicking it sends the artifact content to the local server, which renders and returns the PDF
- The service worker (`service-worker.js`) handles the server communication and triggers the Chrome download dialog

**Context menu**

Right-click any page → **Convert page to PDF** or **Convert selection to PDF** (server must be running).

## Architecture

```
convert-pdf/
├── server.js          Express + Puppeteer engine
├── adapters.js        File type adapters + type detection
├── public/
│   └── index.html     Single-page UI (vanilla HTML/CSS/JS)
├── extension/
│   ├── manifest.json
│   ├── service-worker.js   Background: server communication + downloads
│   ├── content-claude.js   claude.ai artifact detection + floating panel
│   └── popup.html / popup.js
├── package.json
├── README.md
└── CHANGELOG.md
```

## Troubleshooting

**Server won't start**
- Make sure port 3000 is free: `npx kill-port 3000`
- Check that Puppeteer/Chrome installed correctly: `npx puppeteer browsers install chrome`

**PDF is blank**
- Check if the content has `@media print` rules hiding elements (these are auto-disabled, but custom ones may slip through)
- Try a different file type override if auto-detection is wrong

**JSX conversion fails**
- The JSX must be a self-contained file. External imports (other than React) won't resolve.
- Check the error message for the specific syntax error and line number.

**Fonts look different**
- The PDF uses whatever fonts are available in the system Chrome installation
- Google Fonts are loaded via CDN for JSX files that reference them
- Adjust the Font Scale slider to compensate

**Extension: PDF button shows "Error" for large artifacts**
- This was caused by a call stack overflow when base64-encoding large PDF buffers. Fixed in v1.0.1.
- If you still see it, make sure the extension is up to date (reload it at `chrome://extensions`).

**Extension: ConvertPDF panel not appearing on claude.ai**
- Confirm the local server is running (`npm start`)
- Reload the page after starting the server
- Check the browser console for `[ConvertPDF]` log lines to confirm the content script loaded
