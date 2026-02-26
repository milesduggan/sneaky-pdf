const puppeteer = require('puppeteer');
const path = require('path');

const SVG_ICON = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
  <defs>
    <linearGradient id="docGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#1a1a2e"/>
      <stop offset="100%" stop-color="#4a6cf7"/>
    </linearGradient>
    <linearGradient id="foldGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#3b5ce4"/>
      <stop offset="100%" stop-color="#1a1a2e"/>
    </linearGradient>
    <linearGradient id="arrowGrad" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#ffffff"/>
      <stop offset="100%" stop-color="#e0e6ff"/>
    </linearGradient>
    <filter id="shadow" x="-10%" y="-10%" width="130%" height="140%">
      <feDropShadow dx="0" dy="2" stdDeviation="3" flood-color="#000000" flood-opacity="0.25"/>
    </filter>
    <clipPath id="docClip">
      <path d="M 16 10 L 82 10 L 112 40 L 112 108 Q 112 118 102 118 L 26 118 Q 16 118 16 108 Z"/>
    </clipPath>
  </defs>

  <!-- Document body with rounded bottom corners and corner fold -->
  <path
    d="M 16 10 L 82 10 L 112 40 L 112 108 Q 112 118 102 118 L 26 118 Q 16 118 16 108 Z"
    fill="url(#docGrad)"
    filter="url(#shadow)"
  />

  <!-- Subtle inner highlight along the left/top edge -->
  <path
    d="M 16 10 L 82 10 L 112 40 L 112 108 Q 112 118 102 118 L 26 118 Q 16 118 16 108 Z"
    fill="none"
    stroke="rgba(255,255,255,0.08)"
    stroke-width="1.5"
    clip-path="url(#docClip)"
  />

  <!-- Corner fold triangle -->
  <path
    d="M 82 10 L 82 34 Q 82 40 88 40 L 112 40 Z"
    fill="url(#foldGrad)"
    opacity="0.85"
  />

  <!-- Fold edge highlight -->
  <line x1="82" y1="10" x2="112" y2="40" stroke="rgba(255,255,255,0.15)" stroke-width="0.75"/>

  <!-- Down arrow: stem -->
  <rect
    x="54" y="50" width="20" height="30" rx="3" ry="3"
    fill="url(#arrowGrad)" opacity="0.95"
  />

  <!-- Down arrow: chevron head -->
  <path
    d="M 44 78 L 64 100 L 84 78"
    fill="none"
    stroke="url(#arrowGrad)"
    stroke-width="8"
    stroke-linecap="round"
    stroke-linejoin="round"
    opacity="0.95"
  />
</svg>
`;

const sizes = [16, 48, 128];
const outputDir = path.join(__dirname, 'extension', 'icons');

(async () => {
  console.log('Launching Puppeteer...');
  const browser = await puppeteer.launch({
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
    defaultViewport: null,
  });

  for (const size of sizes) {
    const page = await browser.newPage();
    await page.setViewport({ width: size, height: size, deviceScaleFactor: 1 });

    const svgWithSize = SVG_ICON.replace(
      'viewBox="0 0 128 128"',
      `viewBox="0 0 128 128" width="${size}" height="${size}"`
    );

    const html = `<!DOCTYPE html>
<html>
<head>
<style>
  * { margin: 0; padding: 0; }
  html, body { width: ${size}px; height: ${size}px; overflow: hidden; background: transparent; }
  body { display: flex; align-items: center; justify-content: center; }
</style>
</head>
<body>
${svgWithSize}
</body>
</html>`;

    await page.setContent(html, { waitUntil: 'networkidle0' });

    const outPath = path.join(outputDir, `icon-${size}.png`);
    await page.screenshot({
      path: outPath,
      type: 'png',
      omitBackground: true,
      clip: { x: 0, y: 0, width: size, height: size },
    });

    console.log(`Saved ${outPath} (${size}x${size})`);
    await page.close();
  }

  await browser.close();
  console.log('Done. All icons generated.');
})();
