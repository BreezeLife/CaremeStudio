import { apiFetch } from './session.js';
export function createIntake({ $, escapeHtml, setView }) {
  const queue = [];
  const desk = $('.intake-desk');
  const note = $('#submission-note');
  const textArea = $('#material-text');
  const status = $('#intake-status');
  const metadataFields = {
    concern: 'intake-concern', area: 'intake-area', duration: 'intake-duration',
    goal: 'intake-goal', productExperience: 'intake-product', source: 'intake-source'
  };
  let saving = false;
  let requestKey = '';
  let savedDraft = '';
  let preview;

  function changed() {
    requestKey = '';
    $('#save-submission').textContent = '保存草稿';
    status.textContent = '';
    updateControls();
  }

  function updateControls() {
    $('#save-submission').disabled = saving || !(queue.length || note.value.trim() || textArea.value.trim());
    $('#clear-items').disabled = saving || !queue.length;
    $('#add-text').disabled = saving || !textArea.value.trim();
    $('#item-count').textContent = queue.length;
    $('#note-count').textContent = note.value.length + ' / 1200';
  }

  function renderQueue() {
    const list = $('#upload-queue');
    list.classList.toggle('empty-queue', !queue.length);
    list.innerHTML = queue.length ? queue.map((item, index) => `
      <div class="queue-item" draggable="true" data-index="${index}">
        <div class="queue-thumb">${item.file ? `<img src="${item.url}" alt="" />` : '<span class="queue-text">文</span>'}</div>
        <button type="button" class="queue-item-main" data-preview aria-expanded="${preview === item}" aria-label="${preview === item ? '收起' : '预览'}材料 ${index + 1}">
          <strong>${escapeHtml(item.file?.name || item.text)}</strong><small>${index + 1} · ${item.file ? Math.ceil(item.file.size / 1024) + ' KB' : item.text.length + ' 字'} · ${preview === item ? '收起' : '预览'}</small>
        </button>
        <div class="item-tools">
          <button type="button" data-move="-1" aria-label="材料 ${index + 1} 上移" ${index === 0 ? 'disabled' : ''}>上移</button>
          <button type="button" data-move="1" aria-label="材料 ${index + 1} 下移" ${index === queue.length - 1 ? 'disabled' : ''}>下移</button>
          <button type="button" data-remove aria-label="移除材料 ${index + 1}">移除</button>
        </div>
        ${preview === item ? `<div class="queue-preview">${item.file ? `<img src="${item.url}" alt="${escapeHtml(item.file.name || '所选图片')}" />` : `<p>${escapeHtml(item.text)}</p>`}</div>` : ''}
      </div>`).join('') : '<p class="queue-hint">添加的材料将按此顺序保存。</p>';
    updateControls();
  }

  function addFiles(files) {
    if (saving) return;
    const images = [...files].filter(file => file.type.startsWith('image/'));
    for (const file of images) queue.push({ file, url: URL.createObjectURL(file) });
    changed();
    if (images.length < files.length) status.textContent = '仅接受图片文件，其他文件已跳过。';
    renderQueue();
  }

  function addText(value) {
    if (saving || !value.trim()) return;
    queue.push({ text: value.trim() });
    changed();
    renderQueue();
  }

  function moveItem(from, to) {
    if (saving || from === to || from < 0 || to < 0 || from >= queue.length || to >= queue.length) return;
    const [item] = queue.splice(from, 1);
    queue.splice(to, 0, item);
    changed();
    renderQueue();
    $('#upload-queue [data-index="' + to + '"] button:not(:disabled)')?.focus();
  }

  function clearQueue() {
    for (const item of queue) if (item.url) URL.revokeObjectURL(item.url);
    queue.length = 0;
    preview = null;
    renderQueue();
  }

  function toggleText(open) {
    $('#material-text-box').hidden = !open;
    $('#write-text').setAttribute('aria-expanded', String(open));
    if (open) textArea.focus();
  }

  function showReceipt(id) {
    savedDraft = id;
    $('#receipt-id').textContent = id;
    $('#intake-receipt').hidden = false;
  }

  async function save() {
    if ($('#save-submission').disabled || saving) return;
    saving = true;
    desk.inert = true;
    desk.setAttribute('aria-busy', 'true');
    requestKey ||= crypto.randomUUID?.() || 'web-' + Date.now() + '-' + Math.random().toString(36).slice(2);
    $('#save-submission').textContent = '正在保存…';
    status.textContent = '';
    const form = new FormData();
    form.append('idempotencyKey', requestKey);
    form.append('note', note.value.trim());
    const metadata = Object.fromEntries(Object.entries(metadataFields).map(([key, id]) => [key, $('#' + id).value.trim()]));
    form.append('metadata', JSON.stringify(metadata));
    const items = queue.slice();
    if (textArea.value.trim()) items.push({ text: textArea.value.trim() });
    if (!items.length && note.value.trim()) items.push({ text: note.value.trim() });
    items.forEach((item, index) => {
      if (item.file) form.append('items[' + index + '][file]', item.file, item.file.name);
      else form.append('items[' + index + '][text]', item.text);
    });
    try {
      const response = await apiFetch('/api/submissions', { method: 'POST', body: form });
      const result = await response.json();
      if (!response.ok || !result.draftId) throw new Error(result.error || '未收到草稿编号');
      requestKey = '';
      clearQueue();
      note.value = '';
      textArea.value = '';
      toggleText(false);
      for (const id of Object.values(metadataFields)) $('#' + id).value = '';
      showReceipt(result.draftId);
      if ($('#view-upload').classList.contains('active-view')) $('#open-receipt').focus();
    } catch (error) {
      status.textContent = '保存未确认，材料已保留。' + (error instanceof TypeError ? '请检查连接后重试。' : error.message + '，请重试。');
    } finally {
      saving = false;
      desk.inert = false;
      desk.removeAttribute('aria-busy');
      $('#save-submission').textContent = status.textContent ? '重试保存' : '保存草稿';
      updateControls();
    }
  }

  function bind() {
    const compact = window.matchMedia('(max-width: 999px)');
    const details = $('#intake-details');
    details.open = !compact.matches;
    compact.addEventListener('change', () => { details.open = !compact.matches; });
    const input = $('#file-input');
    const drop = $('#dropzone');
    $('#choose-files').onclick = () => input.click();
    drop.onclick = event => {
      if (!event.target.closest('button, input')) input.click();
    };
    input.onchange = () => { addFiles(input.files); input.value = ''; };
    for (const type of ['dragenter', 'dragover', 'dragleave', 'drop']) {
      drop.addEventListener(type, event => {
        event.preventDefault();
        drop.classList.toggle('dragover', type === 'dragenter' || type === 'dragover');
        if (type === 'drop') addFiles(event.dataTransfer.files);
      });
    }
    document.addEventListener('paste', event => {
      if (saving || !$('#view-upload').classList.contains('active-view') || event.target.closest?.('input, textarea, [contenteditable]')) return;
      const images = [...(event.clipboardData?.files || [])];
      if (images.length) addFiles(images);
      const text = event.clipboardData?.getData('text/plain');
      if (text) addText(text);
      if (images.length || text) event.preventDefault();
    });
    $('#write-text').onclick = () => toggleText($('#material-text-box').hidden || !!textArea.value.trim());
    $('#add-text').onclick = () => {
      const text = textArea.value;
      textArea.value = '';
      addText(text);
      textArea.focus();
    };
    desk.addEventListener('input', changed);
    $('#clear-items').onclick = () => { clearQueue(); changed(); };
    const list = $('#upload-queue');
    list.onclick = event => {
      const button = event.target.closest('button');
      if (!button || saving) return;
      const index = Number(button.closest('[data-index]').dataset.index);
      if (button.hasAttribute('data-preview')) {
        preview = preview === queue[index] ? null : queue[index];
        renderQueue();
        list.querySelector('[data-index="' + index + '"] [data-preview]').focus({ preventScroll: true });
        return;
      }
      if (button.hasAttribute('data-move')) return moveItem(index, index + Number(button.dataset.move));
      const [item] = queue.splice(index, 1);
      if (preview === item) preview = null;
      if (item.url) URL.revokeObjectURL(item.url);
      changed();
      renderQueue();
      (list.querySelector('button:not(:disabled)') || $('#choose-files')).focus();
    };
    list.ondragstart = event => {
      const row = event.target.closest('[data-index]');
      if (row) event.dataTransfer.setData('application/x-case-item', row.dataset.index);
    };
    list.ondragover = event => event.preventDefault();
    list.ondrop = event => {
      event.preventDefault();
      const index = event.dataTransfer.getData('application/x-case-item');
      const row = event.target.closest('[data-index]');
      if (index !== '' && row) moveItem(Number(index), Number(row.dataset.index));
    };
    $('#save-submission').onclick = save;
    $('#open-receipt').onclick = () => setView('organize', { caseId: savedDraft, origin: 'upload' });
    window.addEventListener('beforeunload', event => {
      if (!saving && !queue.length && !note.value.trim() && !textArea.value.trim() &&
          !Object.values(metadataFields).some(id => $('#' + id).value.trim())) return;
      event.preventDefault();
      event.returnValue = '';
    });
    renderQueue();
  }

  return { bind, lastDraft: () => savedDraft, showReceipt };
}
