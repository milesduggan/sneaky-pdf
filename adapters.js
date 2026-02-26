const fs = require('fs');
const path = require('path');
const os = require('os');
const { execSync } = require('child_process');

let sessionDir;

function getSessionDir() {
  if (!sessionDir) {
    sessionDir = path.join(os.tmpdir(), `convert-pdf-${Date.now()}`);
    fs.mkdirSync(sessionDir, { recursive: true });
  }
  return sessionDir;
}

function setSessionDir(dir) {
  sessionDir = dir;
}

function tempFile(name) {
  return path.join(getSessionDir(), name);
}

// ── HTML ──────────────────────────────────────────────────

function adaptHtml(content, originalDir) {
  // Resolve relative paths to absolute file:/// paths when we know the source dir
  if (originalDir) {
    content = content.replace(
      /(src|href)=["'](?!https?:\/\/|data:|#|\/\/)([^"']+)["']/gi,
      (match, attr, relPath) => {
        const absPath = path.resolve(originalDir, relPath).replace(/\\/g, '/');
        return `${attr}="file:///${absPath}"`;
      }
    );
  }
  const htmlPath = tempFile(`input-${Date.now()}.html`);
  fs.writeFileSync(htmlPath, content, 'utf-8');
  return { htmlPath, cleanup: () => safeUnlink(htmlPath) };
}

// ── Markdown ──────────────────────────────────────────────

function adaptMarkdown(content) {
  const MarkdownIt = require('markdown-it');
  const md = new MarkdownIt({ html: true, linkify: true, typographer: true });
  const rendered = md.render(content);

  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8">
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
         max-width: 800px; margin: 40px auto; padding: 0 20px; color: #1a1a1a;
         font-size: 15px; line-height: 1.7; }
  h1 { font-size: 28px; border-bottom: 2px solid #eee; padding-bottom: 8px; }
  h2 { font-size: 22px; margin-top: 32px; }
  h3 { font-size: 18px; margin-top: 24px; }
  code { background: #f4f4f4; padding: 2px 6px; border-radius: 3px; font-size: 13px; }
  pre { background: #f4f4f4; padding: 16px; border-radius: 6px; overflow-x: auto; }
  pre code { background: none; padding: 0; }
  blockquote { border-left: 4px solid #ddd; margin: 16px 0; padding: 8px 16px; color: #555; }
  table { border-collapse: collapse; width: 100%; margin: 16px 0; }
  th, td { border: 1px solid #ddd; padding: 8px 12px; text-align: left; }
  th { background: #f8f8f8; font-weight: 600; }
  img { max-width: 100%; }
  hr { border: none; border-top: 2px solid #eee; margin: 32px 0; }
</style>
</head><body>${rendered}</body></html>`;

  const htmlPath = tempFile(`md-${Date.now()}.html`);
  fs.writeFileSync(htmlPath, html, 'utf-8');
  return { htmlPath, cleanup: () => safeUnlink(htmlPath) };
}

// ── SVG ───────────────────────────────────────────────────

function adaptSvg(content) {
  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8">
<style>
  body { margin: 0; display: flex; justify-content: center; align-items: flex-start;
         padding: 20px; background: #fff; }
  svg { max-width: 100%; height: auto; }
</style>
</head><body>${content}</body></html>`;

  const htmlPath = tempFile(`svg-${Date.now()}.html`);
  fs.writeFileSync(htmlPath, html, 'utf-8');
  return { htmlPath, cleanup: () => safeUnlink(htmlPath) };
}

// ── JSON ──────────────────────────────────────────────────

function adaptJson(content) {
  // Validate and pretty-print
  const parsed = JSON.parse(content); // will throw if invalid
  const pretty = JSON.stringify(parsed, null, 2);

  // Syntax highlight with CSS classes
  const highlighted = pretty
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"([^"]+)"(\s*:)/g, '<span class="key">"$1"</span>$2')
    .replace(/: "([^"]*)"([,\n]|$)/g, ': <span class="str">"$1"</span>$2')
    .replace(/: (\d+\.?\d*)/g, ': <span class="num">$1</span>')
    .replace(/: (true|false)/g, ': <span class="bool">$1</span>')
    .replace(/: (null)/g, ': <span class="null">$1</span>');

  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8">
<style>
  body { font-family: "SF Mono", "Fira Code", "Consolas", monospace;
         margin: 40px; background: #fafafa; color: #1a1a1a; }
  pre { font-size: 13px; line-height: 1.6; white-space: pre-wrap; word-wrap: break-word; }
  .key { color: #0550ae; font-weight: 600; }
  .str { color: #0a3069; }
  .num { color: #0550ae; }
  .bool { color: #cf222e; }
  .null { color: #8250df; }
</style>
</head><body><pre>${highlighted}</pre></body></html>`;

  const htmlPath = tempFile(`json-${Date.now()}.html`);
  fs.writeFileSync(htmlPath, html, 'utf-8');
  return { htmlPath, cleanup: () => safeUnlink(htmlPath) };
}

// ── CSV ───────────────────────────────────────────────────

async function adaptCsv(content) {
  const { parse } = require('csv-parse/sync');

  const records = parse(content, {
    relax_column_count: true,
    skip_empty_lines: true,
    trim: true,
  });

  if (records.length === 0) {
    throw new Error('CSV file is empty or has no valid rows');
  }

  const headers = records[0];
  const rows = records.slice(1);

  const headerHtml = headers.map(h =>
    `<th>${escapeHtml(h)}</th>`
  ).join('');

  const rowsHtml = rows.map((row, i) =>
    `<tr class="${i % 2 ? 'alt' : ''}">${row.map(cell =>
      `<td>${escapeHtml(cell)}</td>`
    ).join('')}</tr>`
  ).join('\n');

  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8">
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
         margin: 40px; color: #1a1a1a; }
  table { border-collapse: collapse; width: 100%; font-size: 13px; }
  th { background: #2d3748; color: #fff; padding: 10px 14px; text-align: left;
       font-weight: 600; font-size: 12px; text-transform: uppercase; letter-spacing: 0.05em; }
  td { padding: 8px 14px; border-bottom: 1px solid #e2e8f0; }
  tr.alt { background: #f7fafc; }
  tr:hover { background: #edf2f7; }
</style>
</head><body>
<table>
  <thead><tr>${headerHtml}</tr></thead>
  <tbody>${rowsHtml}</tbody>
</table>
</body></html>`;

  const htmlPath = tempFile(`csv-${Date.now()}.html`);
  fs.writeFileSync(htmlPath, html, 'utf-8');
  return { htmlPath, cleanup: () => safeUnlink(htmlPath) };
}

// ── Code / Plaintext ──────────────────────────────────────

function adaptCode(content, language) {
  const langClass = (language && language !== 'plaintext') ? ` class="language-${language}"` : '';
  const escaped = content
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  const langLabel = language ? language : 'plaintext';

  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8">
<link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/highlight.js/11.9.0/styles/github.min.css">
<script src="https://cdnjs.cloudflare.com/ajax/libs/highlight.js/11.9.0/highlight.min.js"><\/script>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { background: #fff; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
  .file-header {
    background: #f6f8fa; border-bottom: 1px solid #d0d7de;
    padding: 8px 16px; font-size: 12px; color: #57606a;
    display: flex; align-items: center; gap: 8px;
  }
  .lang-badge {
    background: #ddf4ff; color: #0969da; border-radius: 4px;
    padding: 1px 6px; font-weight: 600; font-size: 11px; font-family: monospace;
  }
  pre { margin: 0; }
  pre code.hljs { font-size: 13px; line-height: 1.6; padding: 20px; border-radius: 0; }
</style>
</head><body>
<div class="file-header">
  <span class="lang-badge">${langLabel}</span>
</div>
<pre><code${langClass}>${escaped}</code></pre>
<script>hljs.highlightAll();<\/script>
</body></html>`;

  const htmlPath = tempFile(`code-${Date.now()}.html`);
  fs.writeFileSync(htmlPath, html, 'utf-8');
  return { htmlPath, cleanup: () => safeUnlink(htmlPath) };
}

// ── JSX ───────────────────────────────────────────────────

async function adaptJsx(content, opts = {}) {
  const esbuild = require('esbuild');

  // Write JSX source to temp file, appending slides export if not present
  let jsxSource = content;
  if (!/export\s*\{[^}]*slides[^}]*\}/.test(jsxSource) &&
      /const\s+slides\s*=/.test(jsxSource)) {
    jsxSource += '\nexport { slides };\n';
  }

  const jsxPath = tempFile(`jsx-input-${Date.now()}.jsx`);
  fs.writeFileSync(jsxPath, jsxSource, 'utf-8');

  let result;
  try {
    result = await esbuild.build({
      entryPoints: [jsxPath],
      bundle: true,
      platform: 'browser',
      format: 'iife',
      globalName: 'DeckModule',
      external: ['react', 'react-dom'],
      jsx: 'transform',
      write: false,
      logLevel: 'silent',
    });
  } catch (err) {
    safeUnlink(jsxPath);
    const msg = err.errors?.[0]?.text || err.message;
    const loc = err.errors?.[0]?.location;
    const locStr = loc ? ` at line ${loc.line}, column ${loc.column}` : '';
    throw Object.assign(new Error(`JSX syntax error${locStr}: ${msg}`), {
      stage: 'bundling',
      diagnosis: `Fix the syntax error${locStr} and try again.`,
    });
  }

  const bundledJs = result.outputFiles[0].text;
  safeUnlink(jsxPath);

  const mode = opts.mode || 'slides';
  const slideWidth = opts.width || 1100;
  const slideHeight = Math.round(slideWidth / (16 / 9));

  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=DM+Mono:wght@400;500&family=DM+Sans:wght@400;500;600;700&display=swap" rel="stylesheet">
<script src="https://unpkg.com/react@17/umd/react.production.min.js" crossorigin></script>
<script src="https://unpkg.com/react-dom@17/umd/react-dom.production.min.js" crossorigin></script>
<script>
// Shim require() for esbuild's external imports
var _modules = { 'react': React, 'react-dom': ReactDOM };
var require = function(m) { return _modules[m] || {}; };
</script>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: "DM Sans", sans-serif; background: #fff; }
  .pdf-slide {
    width: ${slideWidth}px;
    height: ${slideHeight}px;
    overflow: hidden;
    position: relative;
    page-break-after: always;
  }
  .pdf-slide:last-child { page-break-after: auto; }
  /* Document mode — flow naturally */
  .pdf-doc { width: ${slideWidth}px; }
</style>
</head><body>
<div id="root"></div>
<script>${bundledJs}</script>
<script>
(function() {
  var root = document.getElementById('root');
  var mode = "${mode}";

  if (mode === 'slides' && DeckModule.slides) {
    // Render each slide individually in its own container
    DeckModule.slides.forEach(function(slide, i) {
      var container = document.createElement('div');
      container.className = 'pdf-slide';
      root.appendChild(container);
      // Support multiple slide object shapes:
      // { render: () => <JSX> } — render function returning elements
      // { component: Component, props: {} } — component + props
      // Or slide itself is a component
      var element;
      if (typeof slide.render === 'function') {
        element = slide.render();
      } else if (slide.component) {
        element = React.createElement(slide.component, slide.props || {});
      } else if (typeof slide === 'function') {
        element = React.createElement(slide);
      }
      if (element) ReactDOM.render(element, container);
    });
  } else if (DeckModule.default) {
    // Document mode — render the full component
    root.className = 'pdf-doc';
    ReactDOM.render(React.createElement(DeckModule.default), root);
  }
})();
</script>
</body></html>`;

  const htmlPath = tempFile(`jsx-${Date.now()}.html`);
  fs.writeFileSync(htmlPath, html, 'utf-8');
  return { htmlPath, cleanup: () => safeUnlink(htmlPath) };
}

// ── Type Detection ────────────────────────────────────────

function detectType(content, filename) {
  // If we have a filename, use the extension first
  if (filename) {
    const ext = path.extname(filename).toLowerCase();
    const extMap = {
      '.html': 'html', '.htm': 'html',
      '.jsx': 'jsx', '.tsx': 'jsx',
      '.md': 'md', '.markdown': 'md',
      '.svg': 'svg',
      '.json': 'json',
      '.csv': 'csv',
    };
    if (extMap[ext]) {
      return { type: extMap[ext], confidence: 1.0 };
    }
    const codeExtMap = {
      '.py': 'python', '.js': 'javascript', '.ts': 'typescript',
      '.sql': 'sql', '.sh': 'bash', '.bash': 'bash',
      '.yml': 'yaml', '.yaml': 'yaml', '.toml': 'toml',
      '.txt': 'plaintext', '.rs': 'rust', '.go': 'go',
      '.java': 'java', '.c': 'c', '.h': 'c',
      '.cpp': 'cpp', '.hpp': 'cpp', '.cs': 'csharp',
      '.rb': 'ruby', '.php': 'php', '.r': 'r',
      '.kt': 'kotlin', '.swift': 'swift', '.m': 'objectivec',
    };
    if (codeExtMap[ext]) {
      return { type: 'code', confidence: 1.0, language: codeExtMap[ext] };
    }
  }

  // Content-based detection
  const trimmed = content.trim();

  // HTML
  if (/<!DOCTYPE\s+html/i.test(trimmed) || /^<html[\s>]/i.test(trimmed)) {
    return { type: 'html', confidence: 0.95 };
  }

  // SVG
  if (/^<svg[\s>]/i.test(trimmed) || /^<\?xml[^>]+svg/i.test(trimmed)) {
    return { type: 'svg', confidence: 0.95 };
  }

  // JSX — look for React patterns
  if (/import\s+.*from\s+["']react["']/i.test(trimmed) ||
      /import\s*\{[^}]*\}\s*from\s*["']react["']/i.test(trimmed) ||
      /export\s+default\s+function\s+\w+\s*\(/i.test(trimmed)) {
    return { type: 'jsx', confidence: 0.85 };
  }

  // JSON
  if (/^[\[{]/.test(trimmed)) {
    try {
      JSON.parse(trimmed);
      return { type: 'json', confidence: 0.9 };
    } catch {}
  }

  // Markdown — frontmatter or headings
  if (/^---\n/.test(trimmed) || /^#{1,6}\s+/.test(trimmed)) {
    return { type: 'md', confidence: 0.8 };
  }

  // CSV — multiple comma-separated lines
  const lines = trimmed.split('\n').filter(l => l.trim());
  if (lines.length >= 2) {
    const commas = lines.slice(0, 5).map(l => (l.match(/,/g) || []).length);
    const consistent = commas.every(c => c === commas[0] && c >= 1);
    if (consistent) {
      return { type: 'csv', confidence: 0.7 };
    }
  }

  // HTML tags present (less confident — could be a fragment)
  if (/<[a-z][\s\S]*>/i.test(trimmed)) {
    return { type: 'html', confidence: 0.6 };
  }

  // Fallback — treat as markdown (most forgiving)
  return { type: 'md', confidence: 0.3 };
}

// ── Helpers ───────────────────────────────────────────────

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function safeUnlink(p) {
  try { fs.unlinkSync(p); } catch {}
}

module.exports = {
  adaptHtml,
  adaptMarkdown,
  adaptSvg,
  adaptJson,
  adaptCsv,
  adaptCode,
  adaptJsx,
  detectType,
  getSessionDir,
  setSessionDir,
  tempFile,
};
