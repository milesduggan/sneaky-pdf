// ConvertPDF — Claude.ai artifact detection
// Two strategies: postMessage interception + conversation API fallback

(function () {
  'use strict';
  console.log('[ConvertPDF] content script loaded on', location.href);

  const BUTTON_CLASS = 'convertpdf-btn';
  const PANEL_ID = 'convertpdf-panel';
  let artifacts = new Map(); // id -> artifact
  let orgId = null;
  let lastUrl = location.href;
  let isFetching = false;

  // ── Strategy 1: Intercept postMessage artifacts ───────────

  window.addEventListener('message', (event) => {
    try {
      const data = event.data;
      if (!data || typeof data !== 'object') return;

      // Claude sends artifact content to iframes via postMessage
      // Try multiple possible shapes:
      if (data.type === 'artifact' || data.type === 'ARTIFACT_CONTENT' ||
          data.type === 'content' || data.type === 'render') {
        const content = data.content || data.code || data.source || data.html;
        if (content && typeof content === 'string' && content.length > 10) {
          const id = data.id || data.artifactId || `msg-${Date.now()}`;
          artifacts.set(id, {
            id,
            title: data.title || data.name || 'Artifact',
            content,
            language: data.language || 'text',
            type: data.type || 'text/html',
          });
          refreshPanel();
        }
      }

      // Also check for nested artifact data
      if (data.artifact && typeof data.artifact === 'object') {
        const a = data.artifact;
        const content = a.content || a.code || a.source;
        if (content && typeof content === 'string') {
          const id = a.id || `msg-${Date.now()}`;
          artifacts.set(id, {
            id,
            title: a.title || 'Artifact',
            content,
            language: a.language || 'text',
            type: a.type || 'text/html',
          });
          refreshPanel();
        }
      }
    } catch (e) {
      // Ignore non-artifact messages
    }
  });

  // ── Strategy 2: Conversation API ──────────────────────────

  async function getOrgId() {
    if (orgId) return orgId;

    // Try localStorage
    try {
      const raw = localStorage.getItem('claude-settings');
      if (raw) {
        const settings = JSON.parse(raw);
        if (settings.organizationId) {
          orgId = settings.organizationId;
          return orgId;
        }
      }
    } catch (e) {
      console.warn('[ConvertPDF] localStorage error:', e.message);
    }

    // Try __NEXT_DATA__
    try {
      const script = document.querySelector('script#__NEXT_DATA__');
      if (script) {
        const data = JSON.parse(script.textContent);
        const id = data?.props?.pageProps?.organizationId;
        if (id) {
          orgId = id;
          return orgId;
        }
      }
    } catch (e) {
      console.warn('[ConvertPDF] __NEXT_DATA__ error:', e.message);
    }

    // Try API
    try {
      const resp = await fetch('https://claude.ai/api/organizations', {
        credentials: 'include',
      });
      if (resp.ok) {
        const orgs = await resp.json();
        const chatOrg = orgs.find(o =>
          Array.isArray(o.capabilities) && o.capabilities.includes('chat')
        );
        if (chatOrg) {
          orgId = chatOrg.uuid;
          return orgId;
        }
      }
    } catch (e) {
      console.error('[ConvertPDF] /api/organizations error:', e.message);
    }

    return null;
  }

  function getConversationId() {
    const path = window.location.pathname;
    const href = window.location.href;
    // Try pathname first, then full href, then hash
    const match = path.match(/\/chat\/([\w-]+)/) ||
                  href.match(/\/chat\/([\w-]+)/) ||
                  window.location.hash.match(/\/chat\/([\w-]+)/);
    const id = match ? match[1] : null;
    return id;
  }

  async function fetchArtifactsFromApi() {
    if (isFetching) return;
    isFetching = true;
    try {
      const oid = await getOrgId();
      const cid = getConversationId();
      if (!oid || !cid) return;

      const url = `https://claude.ai/api/organizations/${oid}/chat_conversations/${cid}?tree=True&rendering_mode=messages&render_all_tools=true`;
      const resp = await fetch(url, {
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
      });

      if (!resp.ok) return;

      const data = await resp.json();

      let found = 0;
      for (const msg of data.chat_messages || []) {
        if (msg.sender !== 'assistant') continue;
        if (!Array.isArray(msg.content)) continue;

        for (const block of msg.content) {
          if (block.type === 'tool_use' && block.input) {
            const name = block.name;
            const inp = block.input;

            // Match: artifacts, create_file, or any tool_use with content/code
            if (name === 'artifacts' || name === 'create_file') {
              const content = inp.content || inp.file_text || inp.code;
              // create_file uses file_path; artifacts uses title
              const rawName = inp.title || inp.file_name || inp.file_path || inp.name || 'Untitled';
              // Strip directory path, keep just filename
              const title = rawName.includes('/') ? rawName.split('/').pop() : rawName;
              if (content && typeof content === 'string' && content.length > 20) {
                found++;
                const id = inp.id || `${name}-${found}`;
                artifacts.set(id, {
                  id,
                  title,
                  content,
                  language: inp.language || 'text',
                  type: inp.type || 'text/plain',
                });
              }
            }
          }
        }
      }

      if (found > 0) refreshPanel();
    } catch (err) {
      console.error('[ConvertPDF] API fetch error:', err);
    } finally {
      isFetching = false;
    }
  }

  // ── MIME type mapping ─────────────────────────────────────

  function mimeToConvertType(mimeType) {
    if (!mimeType) return null;
    if (mimeType.includes('react')) return 'jsx';
    if (mimeType.includes('html')) return 'html';
    if (mimeType.includes('svg')) return 'svg';
    if (mimeType === 'text/markdown' || mimeType.includes('markdown')) return 'md';
    if (mimeType.includes('json')) return 'json';
    if (mimeType.includes('csv')) return 'csv';
    // Code / plaintext types
    if (mimeType.includes('python') || mimeType.includes('javascript') ||
        mimeType.includes('typescript') || mimeType.includes('sql') ||
        mimeType.includes('x-sh') || mimeType.includes('yaml') ||
        mimeType.includes('plain')) return 'code';
    return null;
  }

  // ── Badge helpers ─────────────────────────────────────────

  const TYPE_BADGE = {
    html:  { label: 'HTML', color: '#1e40af', bg: '#dbeafe' },
    svg:   { label: 'SVG',  color: '#1e40af', bg: '#dbeafe' },
    jsx:   { label: 'JSX',  color: '#6b21a8', bg: '#f3e8ff' },
    code:  { label: 'CODE', color: '#6b21a8', bg: '#f3e8ff' },
    json:  { label: 'JSON', color: '#166534', bg: '#dcfce7' },
    csv:   { label: 'CSV',  color: '#166534', bg: '#dcfce7' },
    md:    { label: 'MD',   color: '#374151', bg: '#f3f4f6' },
  };

  function makeBadge(artifact) {
    const convertType = mimeToConvertType(artifact.type);
    // For code, prefer the language name if available
    let key = convertType || 'md';
    let labelOverride = null;
    if (key === 'code' && artifact.language && artifact.language !== 'text') {
      labelOverride = artifact.language.toUpperCase().slice(0, 6);
    }
    const spec = TYPE_BADGE[key] || TYPE_BADGE.md;
    const badge = document.createElement('span');
    badge.textContent = labelOverride || spec.label;
    Object.assign(badge.style, {
      fontSize: '9px', fontWeight: '700', fontFamily: 'monospace',
      padding: '2px 5px', borderRadius: '3px', flexShrink: '0',
      color: spec.color, background: spec.bg, letterSpacing: '0.04em',
    });
    return badge;
  }

  function smartTitle(artifact) {
    const raw = artifact.title || '';
    if (raw && raw !== 'Untitled') return { text: raw, preview: false };
    // Generate preview from content
    const stripped = artifact.content
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 50);
    return { text: stripped || 'Untitled', preview: !stripped ? false : true };
  }

  // ── Convert ───────────────────────────────────────────────

  function convertArtifact(artifact, btn) {
    btn.disabled = true;
    btn.textContent = '...';

    // Extension context can be invalidated after reload
    if (!chrome.runtime?.id) {
      btn.textContent = '↻';
      btn.title = 'Extension was reloaded — refresh this page (Ctrl+Shift+R)';
      btn.disabled = false;
      return;
    }

    const type = mimeToConvertType(artifact.type);
    const language = (type === 'code' && artifact.language && artifact.language !== 'text')
      ? artifact.language : undefined;
    const dlName = smartTitle(artifact).text.replace(/[/\\:*?"<>|]/g, '-').slice(0, 80);
    chrome.runtime.sendMessage(
      {
        action: 'convert',
        data: {
          code: artifact.content,
          type: type || undefined,
          language,
          fontScale: 1.0,
          width: 1100,
          mode: 'document',
          filename: `${dlName}.pdf`,
        },
      },
      (r) => {
        if (chrome.runtime.lastError) {
          console.error('[ConvertPDF] runtime error:', chrome.runtime.lastError.message);
          btn.textContent = 'Error';
        } else if (r?.success) {
          btn.textContent = 'Done!';
        } else {
          btn.textContent = 'Error';
          console.error('[ConvertPDF] convert error:', r?.error);
        }
        setTimeout(() => { btn.textContent = 'PDF'; btn.disabled = false; }, 2000);
      }
    );
  }

  // ── Floating panel ────────────────────────────────────────

  function refreshPanel() {
    const existing = document.getElementById(PANEL_ID);
    if (existing) existing.remove();

    const list = Array.from(artifacts.values());
    if (!list.length) return;

    const panel = document.createElement('div');
    panel.id = PANEL_ID;
    Object.assign(panel.style, {
      position: 'fixed',
      bottom: '20px',
      right: '20px',
      zIndex: '99999',
      background: '#1a1a2e',
      color: '#fff',
      borderRadius: '10px',
      boxShadow: '0 4px 20px rgba(0,0,0,0.3)',
      fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      fontSize: '13px',
      maxWidth: '300px',
      overflow: 'hidden',
    });

    const header = document.createElement('div');
    Object.assign(header.style, {
      padding: '10px 14px',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      borderBottom: '1px solid rgba(255,255,255,0.1)',
      cursor: 'pointer',
    });

    const title = document.createElement('span');
    title.textContent = `ConvertPDF (${list.length})`;
    title.style.fontWeight = '600';
    const toggle = document.createElement('span');
    toggle.textContent = '\u25BE';
    toggle.style.fontSize = '10px';
    header.append(title, toggle);
    panel.appendChild(header);

    const body = document.createElement('div');
    body.style.maxHeight = '200px';
    body.style.overflowY = 'auto';

    for (const artifact of list) {
      const row = document.createElement('div');
      Object.assign(row.style, {
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        padding: '8px 14px', borderBottom: '1px solid rgba(255,255,255,0.05)', gap: '8px',
      });

      const { text: titleText, preview } = smartTitle(artifact);
      const label = document.createElement('span');
      label.textContent = titleText;
      Object.assign(label.style, {
        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
        flex: '1', fontSize: '12px', opacity: preview ? '0.55' : '0.9',
        fontStyle: preview ? 'italic' : 'normal',
      });

      const badge = makeBadge(artifact);

      const btn = document.createElement('button');
      btn.className = BUTTON_CLASS;
      btn.textContent = 'PDF';
      Object.assign(btn.style, {
        padding: '3px 10px', fontSize: '11px', fontWeight: '600',
        background: '#4a4ae8', color: '#fff', border: 'none',
        borderRadius: '4px', cursor: 'pointer', flexShrink: '0',
      });
      btn.onmouseenter = () => { btn.style.background = '#5c5cf0'; };
      btn.onmouseleave = () => { btn.style.background = '#4a4ae8'; };
      btn.onclick = (e) => { e.stopPropagation(); convertArtifact(artifact, btn); };

      row.append(label, badge, btn);
      body.appendChild(row);
    }

    panel.appendChild(body);

    let collapsed = false;
    header.onclick = () => {
      collapsed = !collapsed;
      body.style.display = collapsed ? 'none' : 'block';
      toggle.textContent = collapsed ? '\u25B8' : '\u25BE';
    };

    document.body.appendChild(panel);
  }

  // ── URL polling (most reliable for SPAs) ────────────────

  // Simple URL poll — works regardless of how the SPA navigates
  setInterval(() => {
    const now = location.href;
    if (now !== lastUrl) {
      lastUrl = now;
      artifacts.clear();
      refreshPanel();
      setTimeout(fetchArtifactsFromApi, 500);
    }
    // Also retry if we're on a chat but haven't found artifacts
    const cid = getConversationId();
    if (cid && artifacts.size === 0) {
      fetchArtifactsFromApi();
    }
  }, 1000);

  // ── Init ──────────────────────────────────────────────────

  fetchArtifactsFromApi();
})();
