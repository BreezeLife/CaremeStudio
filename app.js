import { apiFetch, bindSession } from './session.js?v=20261222-token';
import { createTaskBoard } from './dashboard.js';
import { createNavigation } from './navigation.js';
import { createWorkspace } from './workspace.js';

import { createIntake } from './intake.js';
import { createDuplicateReview } from './duplicates.js';

const state = { view: '', submissions: [], inboxKind: '', inboxLimit: 20, inboxRequest: 0, historyCatalogFile: null, historyMediaFiles: [] };
const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
const escapeHtml = (value) => String(value).replace(/[&<>'"]/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', "'":'&#39;', '"':'&quot;' }[ch]));
function toast(message, kind = 'info') {
  const node = document.createElement('div');
  node.className = 'toast ' + kind;
  node.textContent = message;
  $('#toast-region').append(node);
  requestAnimationFrame(() => node.classList.add('show'));
  setTimeout(() => {
    node.classList.remove('show');
    setTimeout(() => node.remove(), 250);
  }, 3200);
}
const navigation = createNavigation({ open: showView, readPage, canLeave: () => state.view !== 'organize' || workspace.canLeave() });
const setView = navigation.navigate;
const workspace = createWorkspace({ $, $$, escapeHtml, toast, setView, navigation, readAsDataUrl });

const taskBoard = createTaskBoard({ $, escapeHtml, setView });
const intake = createIntake({ $, escapeHtml, setView });
const duplicates = createDuplicateReview({ $, $$, escapeHtml, setView, toast });

function readPage(view) {
  const result = { scroll: window.scrollY };
  if (view === 'home') Object.assign(result, taskBoard.snapshot());
  if (view === 'library' || view === 'review') Object.assign(result, workspace.pageState(view));
  if (view === 'inbox') Object.assign(result, {
    query: $('#inbox-search').value, kind: state.inboxKind, limit: state.inboxLimit,
    expanded: $$('.linked-cases[open]').map(group => group.dataset.receipt)
  });
  if (view === 'upload') result.draftId = intake.lastDraft();
  if (view === 'duplicates') result.stage = duplicates.stage();
  const focused = document.activeElement;
  if (focused?.matches('[data-open-case], [data-inbox-case], [data-compare-case], [data-review-case]')) {
    result.focus = { ...focused.dataset };
  }
  return result;
}

let viewRequest = 0;
async function showView(view, options = {}, page) {
  const request = ++viewRequest;
  if (state.view === 'organize') workspace.leave();
  const previous = state.view;
  state.view = view;
  $$('.view').forEach(el => el.classList.toggle('active-view', el.id === `view-${view}`));
  $$('.nav-item').forEach(el => {
    const active = el.dataset.view === view;
    el.classList.toggle('active', active);
    if (active) el.setAttribute('aria-current', 'page');
    else el.removeAttribute('aria-current');
  });
  window.scrollTo(0, 0);
  const heading = $('#view-' + view + ' h1');
  if (previous !== view) {
    $('#toast-region').replaceChildren();
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }
  document.title = $('.nav-item.active span:nth-child(2)').textContent + ' · 肤小宝案例工作台';
  if (view === 'home') await loadHome(page);
  if (view === 'upload' && page?.draftId) intake.showReceipt(page.draftId);
  if (view === 'library') await workspace.loadCatalog(page);
  if (view === 'inbox') {
    if (page) {
      $('#inbox-search').value = page.query || '';
      state.inboxKind = page.kind || '';
      state.inboxLimit = page.limit || 20;
    }
    await loadInbox();
  }
  if (view === 'organize') await workspace.openQueue(options.caseId, options);
  if (view === 'duplicates') {
    await duplicates.load(page?.stage || options.stage);
    if (request === viewRequest && options.pairId && !page) {
      const pair = Array.from(document.querySelectorAll('[data-pair]')).find(el => el.dataset.pair === options.pairId);
      pair?.scrollIntoView({ block: 'start' });
      if (pair) { pair.tabIndex = -1; pair.focus({ preventScroll: true }); }
    }
  }
  if (view === 'review') await workspace.loadReview(page || options);
  if (request !== viewRequest || !page) return;
  window.scrollTo(0, page.scroll || 0);
  if (view === 'inbox' && page.expanded) {
    for (const group of $$('.linked-cases')) group.open = page.expanded.includes(group.dataset.receipt);
    window.scrollTo(0, page.scroll || 0);
  }
  if (view === 'library') $('#library-case-list').scrollTop = page.listScroll || 0;
  for (const key of ['openCase', 'inboxCase', 'compareCase', 'reviewCase']) {
    if (!page.focus?.[key]) continue;
    const buttons = $$('#view-' + view + ' button');
    buttons.find(button => button.dataset[key] === page.focus[key])?.focus({ preventScroll: true });
  }
}

let homeRequest = 0;
async function loadHome(saved) {
  if (saved?.channel) $('#task-channel').value = saved.channel;
  const ticket = ++homeRequest;
  const message = $('#home-message');
  message.textContent = '正在读取工作台…';
  message.hidden = false;
  $('#home-content').hidden = true;
  $('#home-retry').hidden = true;
  try {
    const response = await apiFetch('/api/home?channel=' + $('#task-channel').value);
    if (!response.ok) throw new Error();
    const data = await response.json();
    if (ticket !== homeRequest) return;
    for (const key of ['cases', 'submissions', 'duplicates']) $('#home-' + key).textContent = data[key];
    $('#nav-case-count').hidden = false;
    $('#nav-case-count').textContent = data.cases;
    taskBoard.update(data, saved);
    $('#home-list').innerHTML = data.recent.map(entry => {
      const date = new Date(entry.updatedAt);
      const updated = Number.isFinite(+date) ? date.toLocaleDateString('zh-CN') : '';
      return `<a class="home-row" href="#/organize/${encodeURIComponent(entry.id)}" data-home-case="${escapeHtml(entry.id)}"><strong>${escapeHtml(entry.title || '未命名案例')}</strong><span>${entry.images ? entry.images + ' 张图片' : '文字案例'}</span><time>${updated}</time></a>`;
    }).join('') || '<p class="workspace-empty">还没有案例，可从「录入新案例」开始。</p>';
    message.hidden = true;
    $('#home-content').hidden = false;
  } catch {
    if (ticket !== homeRequest) return;
    message.textContent = '工作台数据读取失败。';
    $('#home-retry').hidden = false;
  }
}

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ name: file.name, mimeType: file.type || 'application/octet-stream', dataUrl: reader.result });
    reader.onerror = () => reject(new Error('无法读取文件，请重新选择'));
    reader.readAsDataURL(file);
  });
}

function updateHistoryImportStatus() {
  const catalog = state.historyCatalogFile?.name || '未选择案例目录';
  const media = state.historyMediaFiles.length ? state.historyMediaFiles.length + ' 张展示图' : '未选择展示图文件夹';
  $('#history-import-status').textContent = catalog + ' · ' + media;
  $('#start-history-import').disabled = !state.historyCatalogFile;
}

async function importHistoryCatalog() {
  const button = $('#start-history-import');
  const status = $('#history-import-status');
  if (button.disabled || !state.historyCatalogFile) return;
  button.disabled = true;
  $('#import-history-button').disabled = true;
  $('#select-history-media').disabled = true;
  button.textContent = '正在导入…';
  try {
    const catalog = JSON.parse(await state.historyCatalogFile.text());
    const records = Array.isArray(catalog) ? catalog : catalog.records;
    if (!Array.isArray(records) || !records.length) throw new Error('所选文件中没有案例记录');
    const media = await Promise.all(state.historyMediaFiles.map(readAsDataUrl));
    const response = await apiFetch('/api/import', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ records, media })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || '导入失败');
    const report = result.report;
    status.textContent = `已导入 ${report.imported} 条，已有 ${report.alreadyImported} 条，缺少 ${report.missingImages} 张图片。`;
    if (report.duplicateIds) status.textContent += ` 已跳过 ${report.duplicateIds} 条编号异常的记录。`;
    toast('导入完成', 'success');
    workspace.loadCatalog();
  } catch (error) {
    status.textContent = '导入未完成。' + (error instanceof SyntaxError ? '请检查目录文件的 JSON 格式。' : error.message);
  } finally {
    button.disabled = false;
    $('#import-history-button').disabled = false;
    $('#select-history-media').disabled = false;
    button.textContent = '开始导入';
  }
}

async function loadInbox() {
  const request = ++state.inboxRequest;
  $('#inbox-summary').textContent = '正在读取收件…';
  $('#inbox-list').setAttribute('aria-busy', 'true');
  $('#inbox-footer').hidden = true;
  for (const button of $$('[data-inbox-kind]')) button.disabled = true;
  try {
    const response = await apiFetch('/api/submissions?view=inbox');
    if (!response.ok) throw new Error();
    const data = await response.json();
    if (request !== state.inboxRequest) return;
    state.submissions = data.submissions;
    for (const button of $$('[data-inbox-kind]')) button.disabled = false;
    renderInbox();
  } catch {
    if (request !== state.inboxRequest) return;
    state.submissions = [];
    $('#inbox-summary').textContent = '暂时无法读取收件记录';
    for (const count of $$('[data-inbox-count]')) count.textContent = '—';
    $('#inbox-list').innerHTML = '<div class="surface-empty"><button class="button button-quiet" data-inbox-retry>重新读取</button></div>';
  } finally {
    if (request === state.inboxRequest) $('#inbox-list').removeAttribute('aria-busy');
  }
}

function renderInbox() {
  const query = $('#inbox-search').value.trim().toLowerCase();
  const found = state.submissions.filter(item => [item.title, item.note, item.id, ...item.caseIds, ...item.linkedCases.map(entry => entry.title)]
    .join(' ').toLowerCase().includes(query));
  const groups = { '': found, images: found.filter(item => item.imageCount > 0), text: found.filter(item => item.textCount > 0 && !item.imageCount) };
  for (const button of $$('[data-inbox-kind]')) {
    button.setAttribute('aria-pressed', String(button.dataset.inboxKind === state.inboxKind));
    $('[data-inbox-count]', button).textContent = groups[button.dataset.inboxKind].length;
  }
  const matches = groups[state.inboxKind] || found;
  const rows = matches.slice(0, state.inboxLimit);
  $('#inbox-summary').textContent = '共 ' + state.submissions.length + ' 条收件，按提交时间排列';
  $('#inbox-range').textContent = '显示 ' + rows.length + ' 条 · 共 ' + matches.length + ' 条';
  $('#inbox-footer').hidden = !matches.length;
  $('#inbox-more').hidden = matches.length <= rows.length;
  $('#inbox-list').innerHTML = rows.map(item => {
    const caseId = item.caseIds?.[0];
    const label = item.title || item.note || item.items?.[0]?.fileName || '未命名收件';
    const date = new Date(item.createdAt);
    const materials = [item.imageCount && item.imageCount + ' 张图片', item.textCount && item.textCount + ' 段文字'].filter(Boolean).join(' · ') || '暂无材料';
    const status = { saved: '已保存', failed: '处理失败', queued: '待识别', processing: '处理中' }[item.processingStatus] || '待处理';
    const related = item.linkedCases.length > 1 ? `<details class="linked-cases" data-receipt="${escapeHtml(item.id)}"><summary>查看 ${item.linkedCases.length} 条关联草稿</summary>
      <ul>${item.linkedCases.map(entry => `<li><button type="button" class="text-button" data-inbox-case="${escapeHtml(entry.id)}">${escapeHtml(entry.title)}</button></li>`).join('')}</ul></details>` : '';
    return `<article class="receipt-row"><div class="receipt-copy"><h2>${escapeHtml(label)}</h2>
      <small title="${escapeHtml(item.id)}">${escapeHtml(caseId || item.id)}</small></div>
      <span class="receipt-meta">${materials}<small>${escapeHtml(Number.isFinite(+date) ? date.toLocaleDateString('zh-CN') : '日期未记录')}</small></span>
      <span class="case-state" data-processing="${escapeHtml(item.processingStatus)}">${status}</span>
      ${related || (caseId ? `<button type="button" class="text-button" data-inbox-case="${escapeHtml(caseId)}">续编草稿</button>` : '<span>暂无草稿</span>')}</article>`;
  }).join('') || `<div class="surface-empty"><strong>${(query || state.inboxKind) ? '没有匹配的收件' : '还没有收件'}</strong>
    <p>${(query || state.inboxKind) ? '试试其他关键词，或清除筛选。' : '保存第一条案例后，就能在这里找到草稿。'}</p>
    <button type="button" class="button button-quiet" ${(query || state.inboxKind) ? 'data-clear-inbox' : 'data-start-intake'}>${(query || state.inboxKind) ? '清除筛选' : '录入案例'}</button></div>`;
}

function bind() {
  const shell = $('.app-shell');
  const sidebarToggle = $('#sidebar-toggle');
  const sidebarCollapsed = localStorage.getItem('careme-sidebar-collapsed') === '1';
  if (sidebarCollapsed) {
    shell.classList.add('sidebar-collapsed');
    sidebarToggle.setAttribute('aria-pressed', 'true');
    sidebarToggle.setAttribute('aria-label', '展开侧栏');
  }
  sidebarToggle.onclick = () => {
    const collapsed = shell.classList.toggle('sidebar-collapsed');
    localStorage.setItem('careme-sidebar-collapsed', collapsed ? '1' : '0');
    sidebarToggle.setAttribute('aria-pressed', String(collapsed));
    sidebarToggle.setAttribute('aria-label', collapsed ? '展开侧栏' : '收起侧栏');
  };
  $$('.nav-item').forEach(link => link.onclick = event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    setView(link.dataset.view);
  });
  $$('[data-view-link]').forEach(button => button.onclick = event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    setView(button.dataset.viewLink, button.dataset.viewLink === 'duplicates' ? { stage: 'pending' } : {});
  });
  $('#home-retry').onclick = () => loadHome();
  $('#task-refresh').onclick = () => loadHome();
  $('#task-channel').onchange = () => loadHome({ ...taskBoard.snapshot(), taskPage: 0 });
  $('#home-list').onclick = event => {
    const link = event.target.closest('[data-home-case]');
    if (link && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      setView('organize', { caseId: link.dataset.homeCase, origin: 'home' });
    }
  };
  $('#rail-search').onclick = () => {
    if (state.view !== 'library') setView('library');
    if (state.view === 'library') $('#library-case-search').focus();
  };
  $('#search-shortcut').textContent = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K';
  document.addEventListener('keydown', event => {
    if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k') return;
    event.preventDefault();
    const search = { library: '#library-case-search', inbox: '#inbox-search', review: '#review-search' };
    if (search[state.view]) $(search[state.view]).focus();
    else $('#rail-search').click();
  });
  $('#import-history-button').onclick = () => $('#history-catalog-input').click();
  $('#select-history-media').onclick = () => $('#history-media-input').click();
  $('#history-catalog-input').onchange = event => { state.historyCatalogFile = event.target.files[0]; updateHistoryImportStatus(); };
  $('#history-media-input').onchange = event => { state.historyMediaFiles = [...event.target.files]; updateHistoryImportStatus(); };
  $('#start-history-import').onclick = importHistoryCatalog;
  $$('[data-inbox-kind]').forEach(button => button.onclick = () => {
    state.inboxKind = button.dataset.inboxKind;
    state.inboxLimit = 20;
    if (!$('#inbox-list [data-inbox-retry]') && !$('#inbox-list').hasAttribute('aria-busy')) renderInbox();
  });
  $('#inbox-search').oninput = () => {
    state.inboxLimit = 20;
    if (!$('#inbox-list [data-inbox-retry]') && !$('#inbox-list').hasAttribute('aria-busy')) renderInbox();
  };
  $('#inbox-list').onclick = event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.hasAttribute('data-inbox-retry')) return loadInbox();
    if (button.hasAttribute('data-start-intake')) return setView('upload');
    if (button.hasAttribute('data-clear-inbox')) {
      $('#inbox-search').value = '';
      state.inboxKind = '';
      state.inboxLimit = 20;
      $('#inbox-search').focus();
      return renderInbox();
    }
    if (button.dataset.inboxCase) setView('organize', { caseId: button.dataset.inboxCase, origin: 'inbox' });
  };
  $('#inbox-more').onclick = () => {
    const previous = state.inboxLimit;
    state.inboxLimit += 20;
    renderInbox();
    $$('.receipt-row')[previous]?.querySelector('button')?.focus();
  };
  intake.bind();
  duplicates.bind();
  workspace.bind();
  for (const type of ['click', 'change']) {
    document.addEventListener(type, event => {
      if (event.target.closest('.active-view') && ['home', 'library', 'inbox', 'duplicates', 'review'].includes(state.view)) navigation.remember();
    });
  }
  $('#inbox-list').addEventListener('toggle', event => {
    if (state.view === 'inbox' && event.target.matches('.linked-cases')) navigation.remember();
  }, true);
  for (const type of ['input', 'scroll']) {
    document.addEventListener(type, () => {
      if (['home', 'library', 'inbox', 'duplicates', 'review'].includes(state.view)) navigation.updateSoon();
    }, { capture: true, passive: true });
  }
  navigation.start();
  updateHistoryImportStatus();
}
bindSession(bind);
