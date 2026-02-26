const PORTS = [3000, 3001];

async function findServer() {
  for (const port of PORTS) {
    try {
      const r = await fetch(`http://localhost:${port}/health`, { signal: AbortSignal.timeout(2000) });
      if (r.ok) return port;
    } catch {}
  }
  return null;
}

async function convertToPdf({ code, type, language, fontScale, width, mode, filename }) {
  const port = await findServer();
  if (!port) {
    throw new Error('ConvertPDF server is not running. Start it with: npm start (in convert-pdf/)');
  }

  const form = new FormData();
  form.append('code', code);
  if (type) form.append('type', type);
  if (language) form.append('language', language);
  form.append('fontScale', String(fontScale || 1.0));
  form.append('width', String(width || 1100));
  form.append('mode', mode || 'document');

  const res = await fetch(`http://localhost:${port}/convert`, {
    method: 'POST',
    body: form,
  });

  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error?.message || 'Conversion failed');
  }

  const buffer = await res.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  const base64 = btoa(binary);
  const url = `data:application/pdf;base64,${base64}`;
  const name = filename || 'converted.pdf';

  await chrome.downloads.download({ url, filename: name, saveAs: true });

  return { success: true, filename: name };
}

// Context menus
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: 'convert-page',
    title: 'Convert page to PDF',
    contexts: ['page'],
  });
  chrome.contextMenus.create({
    id: 'convert-selection',
    title: 'Convert selection to PDF',
    contexts: ['selection'],
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!tab?.id) return;

  try {
    if (info.menuItemId === 'convert-page') {
      const [result] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => document.documentElement.outerHTML,
      });
      if (result?.result) {
        await convertToPdf({
          code: result.result,
          type: 'html',
          filename: (new URL(tab.url).hostname) + '.pdf',
        });
      }
    } else if (info.menuItemId === 'convert-selection') {
      const [result] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => {
          const sel = window.getSelection();
          if (!sel.rangeCount) return '';
          const div = document.createElement('div');
          for (let i = 0; i < sel.rangeCount; i++) {
            div.appendChild(sel.getRangeAt(i).cloneContents());
          }
          return div.innerHTML;
        },
      });
      if (result?.result) {
        await convertToPdf({
          code: result.result,
          type: 'html',
          filename: 'selection.pdf',
        });
      }
    }
  } catch (err) {
    console.error('ConvertPDF error:', err.message);
  }
});

// Message handler for popup and content scripts
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.action === 'convert') {
    convertToPdf(msg.data)
      .then(r => sendResponse(r))
      .catch(e => sendResponse({ success: false, error: e.message }));
    return true; // async response
  }
  if (msg.action === 'healthCheck') {
    findServer()
      .then(port => sendResponse({ online: !!port, port }))
      .catch(() => sendResponse({ online: false }));
    return true;
  }
});
