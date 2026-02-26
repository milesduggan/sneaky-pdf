const express = require('express');
const multer = require('multer');
const puppeteer = require('puppeteer');
const path = require('path');
const fs = require('fs');
const os = require('os');
const adapters = require('./adapters');

const PORT = process.env.PORT || 3000;
const TIMEOUT_MS = 30_000;

// ── Session temp directory ────────────────────────────────

const sessionDir = path.join(os.tmpdir(), `convert-pdf-${Date.now()}`);
fs.mkdirSync(sessionDir, { recursive: true });
adapters.setSessionDir(sessionDir);

function nukeSessionDir() {
  try { fs.rmSync(sessionDir, { recursive: true, force: true }); } catch {}
}

// ── Persistent Puppeteer browser ──────────────────────────

let browser;

async function getBrowser() {
  if (!browser || !browser.connected) {
    if (browser) console.log('Browser disconnected, relaunching...');
    browser = await puppeteer.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });
    console.log('Puppeteer browser launched');
  }
  return browser;
}

// ── Express setup ─────────────────────────────────────────

const app = express();
app.use((req, res, next) => {
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.use(express.json({ limit: '50mb' }));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/health', (req, res) => res.json({ status: 'ok' }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 }, // 50MB
});

// ── Error diagnosis ───────────────────────────────────────

function diagnose(stage, err, content) {
  const result = {
    stage,
    message: err.message || String(err),
    diagnosis: null,
    details: null,
    actions: [{ label: 'Try Again', action: 'retry' }],
  };

  // JSON looks like HTML
  if (stage === 'parsing' && /Unexpected token </.test(err.message)) {
    result.diagnosis = 'This content appears to be HTML, not JSON.';
    result.actions.unshift({ label: 'Convert as HTML', action: 'retryAsType', type: 'html' });
  }

  // JSX bundling error
  if (stage === 'bundling' || err.stage === 'bundling') {
    result.stage = 'bundling';
    result.diagnosis = err.diagnosis || 'Fix the syntax error and try again.';
  }

  // Missing assets
  if (/ERR_FILE_NOT_FOUND/.test(err.message)) {
    result.diagnosis = "External assets couldn't load. Try uploading the file instead of pasting.";
  }

  // Zero-byte PDF
  if (stage === 'pdf' && /empty|zero/i.test(err.message)) {
    result.diagnosis = 'Page rendered but no visible content. CSS may be hiding elements.';
  }

  // Add preview of content
  if (content) {
    result.details = content.substring(0, 200);
  }

  return result;
}

// ── POST /convert ─────────────────────────────────────────

app.post('/convert', upload.single('file'), async (req, res) => {
  let cleanup = null;
  let page = null;

  try {
    // 1. Get content and type info
    let content, filename, originalDir, declaredType;

    if (req.file) {
      // File upload
      content = req.file.buffer.toString('utf-8');
      filename = req.file.originalname;
      // originalDir comes from a header — the client sends the file's directory
      originalDir = req.body.originalDir || null;
    } else if (req.body.code) {
      // Paste mode
      content = req.body.code;
      declaredType = req.body.type || null;
    } else {
      return res.status(400).json({
        success: false,
        error: { stage: 'upload', message: 'No file or code provided', actions: [] },
      });
    }

    if (!content || !content.trim()) {
      return res.status(400).json({
        success: false,
        error: { stage: 'upload', message: 'File is empty', actions: [] },
      });
    }

    // 2. Detect type
    const fontScale = parseFloat(req.body.fontScale) || 1.0;
    const pageWidth = parseInt(req.body.width) || 1100;
    const mode = req.body.mode || 'document';

    let type, confidence, language;
    language = req.body.language || null;
    if (declaredType) {
      type = declaredType;
      confidence = 1.0;
    } else {
      const detected = adapters.detectType(content, filename);
      type = detected.type;
      confidence = detected.confidence;
      if (detected.language && !language) language = detected.language;
    }

    // 3. Run adapter
    let htmlPath;
    try {
      const adapterMap = {
        html: () => adapters.adaptHtml(content, originalDir),
        md: () => adapters.adaptMarkdown(content),
        svg: () => adapters.adaptSvg(content),
        json: () => adapters.adaptJson(content),
        csv: () => adapters.adaptCsv(content),
        code: () => adapters.adaptCode(content, language),
        jsx: () => adapters.adaptJsx(content, { mode, width: pageWidth }),
      };

      const adapterFn = adapterMap[type];
      if (!adapterFn) {
        return res.status(400).json({
          success: false,
          error: {
            stage: 'detection',
            message: `Unsupported file type: ${type}`,
            actions: [{ label: 'Convert as HTML', action: 'retryAsType', type: 'html' }],
          },
        });
      }

      const result = await adapterFn();
      htmlPath = result.htmlPath;
      cleanup = result.cleanup;
    } catch (err) {
      return res.status(400).json({
        success: false,
        error: diagnose('parsing', err, content),
      });
    }

    // 4. Render with Puppeteer (with timeout)
    const b = await getBrowser();
    page = await b.newPage();

    const fileUrl = `file:///${htmlPath.replace(/\\/g, '/')}`;

    // Set up timeout
    const timeoutPromise = new Promise((_, reject) =>
      setTimeout(() => reject(new Error('Conversion timed out after 30 seconds')), TIMEOUT_MS)
    );

    const renderPromise = (async () => {
      await page.goto(fileUrl, { waitUntil: 'networkidle0', timeout: TIMEOUT_MS });

      // Wait for fonts + buffer
      await page.evaluate(() => document.fonts.ready);
      await new Promise(r => setTimeout(r, 200));

      // Disable @media print rules
      await page.evaluate(() => {
        for (const sheet of document.styleSheets) {
          try {
            for (let i = sheet.cssRules.length - 1; i >= 0; i--) {
              if (sheet.cssRules[i].type === CSSRule.MEDIA_RULE &&
                  sheet.cssRules[i].conditionText?.includes('print')) {
                sheet.deleteRule(i);
              }
            }
          } catch {}
        }
      });

      // Apply font scaling
      if (fontScale !== 1.0) {
        await page.evaluate((scale) => {
          const all = document.querySelectorAll('*');
          for (const el of all) {
            if (el.tagName === 'svg' || el.closest('svg')) continue;
            const size = parseFloat(getComputedStyle(el).fontSize);
            if (size) el.style.fontSize = (size * scale) + 'px';
          }
          const svgTexts = document.querySelectorAll('svg text');
          for (const t of svgTexts) {
            const fs = parseFloat(t.getAttribute('font-size'));
            if (fs) t.setAttribute('font-size', (fs * scale).toFixed(1));
          }
        }, fontScale);
      }

      // Generate PDF
      let pdfOpts;
      if (mode === 'slides') {
        const slideHeight = Math.round(pageWidth / (16 / 9));
        pdfOpts = {
          width: `${pageWidth}px`,
          height: `${slideHeight}px`,
          printBackground: true,
          margin: { top: '0px', bottom: '0px', left: '0px', right: '0px' },
        };
      } else {
        const contentHeight = await page.evaluate(() => document.documentElement.scrollHeight);
        pdfOpts = {
          width: `${pageWidth}px`,
          height: `${contentHeight + 40}px`,
          printBackground: true,
          margin: { top: '20px', bottom: '20px', left: '20px', right: '20px' },
        };
      }

      return await page.pdf(pdfOpts);
    })();

    const pdfBuffer = await Promise.race([renderPromise, timeoutPromise]);

    // Check for empty PDF
    if (!pdfBuffer || pdfBuffer.length === 0) {
      throw new Error('Generated PDF is empty');
    }

    // 5. Send PDF
    const outputName = filename
      ? path.basename(filename, path.extname(filename)) + '.pdf'
      : 'converted.pdf';

    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${outputName}"`,
      'Content-Length': pdfBuffer.length,
      'X-Detected-Type': type,
      'X-Detection-Confidence': confidence.toString(),
    });
    res.send(Buffer.from(pdfBuffer));

  } catch (err) {
    console.error('Conversion error:', err.message);
    res.status(500).json({
      success: false,
      error: diagnose('rendering', err),
    });
  } finally {
    if (page) {
      try { await page.close(); } catch {}
    }
    if (cleanup) cleanup();
  }
});

// ── Startup & Shutdown ────────────────────────────────────

async function start() {
  await getBrowser();

  const server = app.listen(PORT, () => {
    console.log(`ConvertPDF running at http://localhost:${PORT}`);
  });

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.log(`Port ${PORT} in use, trying ${+PORT + 1}...`);
      server.close();
      app.listen(+PORT + 1, () => {
        console.log(`ConvertPDF running at http://localhost:${+PORT + 1}`);
      });
    } else {
      throw err;
    }
  });
}

async function shutdown() {
  console.log('\nShutting down...');
  if (browser) {
    try { await browser.close(); } catch {}
  }
  nukeSessionDir();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

start().catch(err => {
  console.error('Failed to start:', err);
  process.exit(1);
});
