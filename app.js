(function () {
  'use strict';

  const dropzone = document.getElementById('dropzone');
  const fileInput = document.getElementById('fileInput');
  const viewer = document.getElementById('viewer');
  const frame = document.getElementById('frame');
  const frameWrap = document.getElementById('frameWrap');
  const textView = document.getElementById('textView');
  const backBtn = document.getElementById('backBtn');
  const viewRawBtn = document.getElementById('viewRawBtn');
  const copyTextBtn = document.getElementById('copyTextBtn');
  const downloadHtmlBtn = document.getElementById('downloadHtmlBtn');
  const fileMeta = document.getElementById('fileMeta');
  const errorBox = document.getElementById('errorBox');

  let currentBlobUrls = [];
  let currentHtml = '';
  let currentText = '';
  let currentSubject = '';
  let showingText = false;

  function showError(msg) {
    errorBox.textContent = '⚠️ ' + msg;
    errorBox.classList.remove('hidden');
  }

  function clearError() {
    errorBox.classList.add('hidden');
    errorBox.textContent = '';
  }

  function revokeBlobs() {
    for (const u of currentBlobUrls) {
      try { URL.revokeObjectURL(u); } catch (e) {}
    }
    currentBlobUrls = [];
  }

  function resetViewer() {
    revokeBlobs();
    frame.src = 'about:blank';
    viewer.classList.add('hidden');
    dropzone.classList.remove('hidden');
    currentHtml = '';
    currentText = '';
    currentSubject = '';
    fileMeta.textContent = '';
    showingText = false;
    frameWrap.classList.remove('hidden');
    textView.classList.add('hidden');
    viewRawBtn.textContent = '본문 텍스트 보기';
    copyTextBtn.classList.add('hidden');
  }

  async function handleFile(file) {
    clearError();
    if (!file) return;
    const name = file.name || 'file';
    if (!/\.(mht|mhtml)$/i.test(name) && file.type !== 'message/rfc822') {
      // Still try — some files have no extension
      console.warn('확장자가 mht/mhtml이 아니에요. 그래도 파싱을 시도할게요.');
    }

    try {
      const buf = await file.arrayBuffer();
      const parsed = MHTParser.parse(buf);
      const rendered = MHTParser.render(parsed);
      const text = MHTParser.extractText(parsed);

      revokeBlobs();
      currentBlobUrls = rendered.blobUrls;
      currentHtml = rendered.html;
      currentText = text;
      currentSubject = rendered.subject || name;

      // Load HTML into sandboxed iframe via blob URL
      const htmlBlob = new Blob([rendered.html], { type: 'text/html;charset=utf-8' });
      const htmlUrl = URL.createObjectURL(htmlBlob);
      currentBlobUrls.push(htmlUrl);
      frame.src = htmlUrl;

      fileMeta.textContent = currentSubject + ' · ' + formatBytes(file.size);
      dropzone.classList.add('hidden');
      viewer.classList.remove('hidden');
    } catch (err) {
      console.error(err);
      showError('파일을 열지 못했어요: ' + (err && err.message ? err.message : err));
    }
  }

  function formatBytes(n) {
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    return (n / 1024 / 1024).toFixed(2) + ' MB';
  }

  // File input
  fileInput.addEventListener('change', function (e) {
    const f = e.target.files && e.target.files[0];
    if (f) handleFile(f);
    fileInput.value = ''; // reset so re-selecting same file works
  });

  // Click zone to open picker
  dropzone.addEventListener('click', function (e) {
    // Avoid double-firing when the label inside is clicked
    if (e.target.closest('.file-btn')) return;
    fileInput.click();
  });

  // Drag & drop
  ['dragenter', 'dragover'].forEach(function (ev) {
    dropzone.addEventListener(ev, function (e) {
      e.preventDefault();
      e.stopPropagation();
      dropzone.classList.add('dragover');
    });
  });
  ['dragleave', 'drop'].forEach(function (ev) {
    dropzone.addEventListener(ev, function (e) {
      e.preventDefault();
      e.stopPropagation();
      dropzone.classList.remove('dragover');
    });
  });
  dropzone.addEventListener('drop', function (e) {
    const f = e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) handleFile(f);
  });

  // Also accept drop anywhere on the page for convenience
  window.addEventListener('dragover', function (e) { e.preventDefault(); });
  window.addEventListener('drop', function (e) {
    e.preventDefault();
    if (viewer.classList.contains('hidden')) {
      const f = e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) handleFile(f);
    }
  });

  // Toolbar buttons
  backBtn.addEventListener('click', resetViewer);

  viewRawBtn.addEventListener('click', function () {
    showingText = !showingText;
    if (showingText) {
      textView.textContent = currentText || '(본문 텍스트를 찾을 수 없어요.)';
      textView.classList.remove('hidden');
      frameWrap.classList.add('hidden');
      viewRawBtn.textContent = '원본 렌더링 보기';
      copyTextBtn.classList.remove('hidden');
    } else {
      textView.classList.add('hidden');
      frameWrap.classList.remove('hidden');
      viewRawBtn.textContent = '본문 텍스트 보기';
      copyTextBtn.classList.add('hidden');
    }
  });

  copyTextBtn.addEventListener('click', async function () {
    if (!currentText) return;
    const original = copyTextBtn.textContent;
    try {
      // 텍스트 뷰에서 사용자가 일부를 선택했다면 그 부분만, 아니면 전체
      const sel = window.getSelection();
      let toCopy = currentText;
      if (sel && sel.toString().trim() && textView.contains(sel.anchorNode)) {
        toCopy = sel.toString();
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(toCopy);
      } else {
        // Fallback for older browsers / file:// contexts
        const ta = document.createElement('textarea');
        ta.value = toCopy;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      copyTextBtn.textContent = '✓ 복사됨';
      setTimeout(function () { copyTextBtn.textContent = original; }, 1500);
    } catch (e) {
      copyTextBtn.textContent = '⚠ 실패';
      setTimeout(function () { copyTextBtn.textContent = original; }, 1500);
    }
  });

  downloadHtmlBtn.addEventListener('click', function () {
    if (!currentHtml) return;
    const blob = new Blob([currentHtml], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safe = (currentSubject || 'page').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80);
    a.href = url;
    a.download = safe + '.html';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  });
})();
