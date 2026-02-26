const $ = (s) => document.querySelector(s);

// Health check
chrome.runtime.sendMessage({ action: 'healthCheck' }, (r) => {
  const dot = $('#statusDot');
  if (r?.online) {
    dot.classList.add('online');
    dot.title = `Server running on port ${r.port}`;
  } else {
    dot.classList.add('offline');
    dot.title = 'Server offline — run npm start in convert-pdf/';
  }
});

// Tabs
document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(t => t.classList.remove('active'));
    tab.classList.add('active');
    $(`#tab-${tab.dataset.tab}`).classList.add('active');
  });
});

// File picker
$('#filePick').addEventListener('click', () => $('#fileInput').click());
let selectedFile = null;
$('#fileInput').addEventListener('change', (e) => {
  selectedFile = e.target.files[0];
  if (selectedFile) {
    $('#fileName').textContent = selectedFile.name;
  }
});

// Font scale slider
$('#fontScale').addEventListener('input', (e) => {
  $('#fontScaleVal').textContent = parseFloat(e.target.value).toFixed(2) + 'x';
});

// Convert
$('#convertBtn').addEventListener('click', async () => {
  const status = $('#status');
  const btn = $('#convertBtn');

  const type = $('#typeSelect').value || undefined;
  const fontScale = parseFloat($('#fontScale').value);
  const width = parseInt($('#pageWidth').value);
  const mode = document.querySelector('input[name="mode"]:checked').value;

  let code, filename;

  // Get content from active tab
  const pasteActive = $('#tab-paste').classList.contains('active');
  if (pasteActive) {
    code = $('#codeInput').value.trim();
    if (!code) {
      status.className = 'status show error';
      status.textContent = 'Paste some content first.';
      return;
    }
  } else {
    if (!selectedFile) {
      status.className = 'status show error';
      status.textContent = 'Pick a file first.';
      return;
    }
    code = await selectedFile.text();
    filename = selectedFile.name.replace(/.[^.]+$/, '') + '.pdf';
  }

  btn.disabled = true;
  status.className = 'status show progress';
  status.textContent = 'Converting...';

  chrome.runtime.sendMessage(
    { action: 'convert', data: { code, type, fontScale, width, mode, filename } },
    (r) => {
      btn.disabled = false;
      if (r?.success) {
        status.className = 'status show success';
        status.textContent = 'PDF downloaded!';
      } else {
        status.className = 'status show error';
        status.textContent = r?.error || 'Conversion failed.';
      }
    }
  );
});