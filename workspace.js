import { apiFetch } from './session.js';
import { createExcerptSources, readSelectedSource, highlightSource } from './excerpt-sources.js';
import { bindReviewForm, formatScopes } from './review-form.js';
import { loadWordPreview } from './word-preview.js';
import { mountGallery } from './material-gallery.js';

const categoryGroups = [
  ['肤质与外观', ['dryness', 'sensitivity', 'acne', 'fine-lines', 'pores', 'pigmentation', 'eye-area']],
  ['皮肤问题记录', ['dermatitis', 'urticaria', 'itch-rash', 'rosacea']],
  ['护理场景', ['daily-care', 'sun-exposure', 'wound-care', 'procedure-care']]
];

const categoryLabels = {
  sensitivity: '敏感与泛红',
  acne: '痘痘与粉刺',
  pores: '油脂与毛孔',
  'procedure-care': '项目后护理'
};

const statusLabels = {
  enrichment: '待补录', draft: '待整理', pending: '待审核', approved: '已审核', revoked: '已撤回'
};
const reviewLabels = { enrichment: '待补录', pending: '待审核', exportable: '可导出', restricted: '导出受限', revoked: '已撤回' };

const profileFields = ['area', 'areaOther', 'concern', 'duration', 'caseDurationDays', 'goal', 'productExperience', 'ageExact', 'ageRange', 'gender', 'skinType', 'skinTypeOther', 'areaDetails', 'symptomPattern', 'symptomPatternOther', 'scenario', 'beforeCondition'];
const intakeFields = ['caseYear', 'followUpDate', 'reportDate', 'followUpQuote', 'productVersion', 'firstUseDate', 'actualDuration', 'usageCount', 'usageMethod', 'authorizationNote'];
const ageRanges = [['', '请选择年龄段'], ...Array.from({ length: 24 }, (_, index) => { const start = index * 5; return [`${start}-${start + 4}`, `${start}–${start + 4}岁`]; }), ['120+', '120岁及以上'], ['unknown', '未知']];
const ageRangeFor = age => { const start = Math.floor(age / 5) * 5; return start >= 120 ? '120+' : `${start}-${start + 4}`; };
const durationMinimum = value => { const matches = String(value || '').match(/\d+(?:\.\d+)?/g); return matches?.length ? Math.max(...matches.map(Number)) : ''; };
const studioBundles = [{
  id: 'bundle-665-water-light',
  name: '665 水光',
  aliases: ['665水光', '665无针水光', '665倍水光'],
  productIds: ['hrd-spray-dressing', 'hrd-gel-dressing', 'hrd-sheet-dressing'],
  image: './product-media/665-water-light-guide.jpg',
  hint: '可按说明图核对洁面、调配敷料、修护贴、喷剂和凝胶的使用顺序。'
}];
const sourceFieldControls = {
  '年龄或年龄段': 'ageRange', '准确年龄': 'ageExact', '性别': 'gender', '肤质': 'skinType', '主要困扰': 'concern',
  '具体部位': 'area', '各部位表现': 'areaDetails', '症状持续时间': 'duration', '出现规律': 'symptomPattern',
  '场景或人群': 'scenario', '客户目标': 'goal', '使用前情况': 'beforeCondition',
  '产品规格与版本': 'productVersion', '首次使用时间': 'firstUseDate', '实际使用时长': 'actualDuration',
  '累计使用次数': 'usageCount', '用法和用量': 'usageMethod', '回访日期': 'followUpDate', '客户原话': 'followUpQuote',
  '反馈变化': 'outcomeSummary', '不适与停用情况': 'adverseEvents', '截图发言与原话': 'followUpQuote',
  '图片授权范围': 'authorizationNote', '图片对应阶段': 'authorizationNote', '图片归属与发言人': 'authorizationNote'
};
const pageSize = 25;

export function createWorkspace({ $, $$, escapeHtml, toast, setView, navigation, readAsDataUrl }) {
  const fields = $('#case-fields');
  const form = $('#case-form');
  const getField = name => form.elements.namedItem(name);
  const edit = { id: '', entry: null, dirty: false, busy: false, readOnly: false, request: 0 };
  const catalog = { cases: [], enrichment: [], page: 0, status: '', loaded: false, request: 0, returnCaseId: '' };
  const queue = { cases: [], visible: [], scope: null, reviewOrder: null, request: 0 };
  const review = { cases: [], visible: [], stage: 'enrichment', limit: 6, request: 0, loaded: false, exporting: false, returnCaseId: '' };
  const evidence = { mode: 'text', index: 0, expanded: true, word: null, controller: null, submissionText: null, submissionRequest: null, excerpt: '' };
  const fieldSources = createExcerptSources({ $, $$, getField, openSource: ref => {
    evidence.target = ref;
    evidence.mode = ref.source === 'word' ? 'word' : 'text';
    showEvidence(true);
    choosePane('evidence');
    renderEvidence();
  } });
  let returnView = 'library';
  let categories;
  let categoryRequest;
  let products = [];
  let productRequest;

  async function getJson(url, options) {
    const response = await apiFetch(url, options);
    const result = await response.json();
    if (!response.ok) {
      const error = new Error(result.error || '请求失败');
      error.status = response.status;
      throw error;
    }
    return result;
  }

  function loadCategories() {
    categoryRequest ||= getJson('/api/categories').then(result => {
      categories = new Map(result.categories.map(({ id, name }) => [id, categoryLabels[id] || name]));
      for (const [label, ids] of categoryGroups) {
        const group = new Option(label, `group:${label}`);
        $('#library-kind').add(group);
        const options = document.createElement('optgroup');
        options.label = label;
        for (const id of ids) {
          if (categories.has(id)) options.append(new Option(categories.get(id), id));
        }
        $('#library-kind').append(options);
      }
    }).catch(error => {
      categoryRequest = null;
      throw error;
    });
    return categoryRequest;
  }

  function loadProducts() {
    productRequest ||= getJson('/api/products').then(result => { products = Array.isArray(result.products) ? result.products : []; }).catch(() => { productRequest = null; products = []; return null; });
    return productRequest;
  }

  function categoryIds(entry) {
    return entry.categoryIds?.length ? entry.categoryIds : [entry.profile?.categoryId].filter(Boolean);
  }

  function status(entry) {
    if (entry.review?.revoked) return 'revoked';
    if (entry.review?.status === 'approved') return entry.reviewVerified === false ? 'pending' : 'approved';
    if (!missingFields(entry.intake || {}).length) return 'pending';
    if (['enrichment', 'imported'].includes(entry.workflowStatus)) return 'enrichment';
    return 'draft';
  }

  function year(entry) {
    const value = entry.intake?.caseYear ?? entry.caseYear ?? entry.caseDate?.slice?.(0, 4);
    return /^(19\d\d|20\d\d|2100)$/.test(String(value)) ? String(value) : '';
  }

  function primaryCategory(entry) {
    const ids = categoryIds(entry);
    return ids.includes(entry.profile?.categoryId) ? entry.profile.categoryId : ids[0];
  }

  function categoryName(entry) {
    const primary = primaryCategory(entry);
    return categories.get(primary) || primary || '待分类';
  }

  function missingFields({ followUpDate } = {}) {
    return [!String(followUpDate || '').trim() && '回访日期'].filter(Boolean);
  }

  function sourceMissingFields(entry) {
    const missing = (Array.isArray(entry?.integration?.missingFields) ? entry.integration.missingFields : [])
      .filter(field => field !== '产品 SKU');
    const completed = new Set(entry?.intake?.sourceCompletedFields || []);
    return missing.filter(label => !completed.has(label));
  }

  function reviewStage(entry) {
    if (entry.review?.revoked) return 'revoked';
    if (entry.exportEligible) return 'exportable';
    if (status(entry) === 'approved') return 'restricted';
    return ['draft', 'enrichment'].includes(status(entry)) ? 'enrichment' : 'pending';
  }

  function libraryFilters() {
    return {
      query: $('#library-case-search').value.trim().toLowerCase(),
      year: $('#library-year').value,
      kind: $('#library-kind').value,
      status: catalog.status
    };
  }

  function matches(entry, filters) {
    const ids = categoryIds(entry);
    if (filters.year && filters.year !== (year(entry) || 'unknown')) return false;
    if (filters.status && filters.status !== status(entry)) return false;
    if (filters.kind === 'uncategorized' && ids.length) return false;
    if (filters.kind && filters.kind !== 'uncategorized') {
      const group = categoryGroups.find(([label]) => filters.kind === `group:${label}`);
      if (!ids.some(id => group ? group[1].includes(id) : id === filters.kind)) return false;
    }
    const words = [entry.title, entry.id, entry.source?.originalFileName, entry.startingSituation,
      entry.profile?.concern, entry.profile?.productExperience, ...(entry.searchTerms || []),
      ...ids.map(id => categories?.get(id) || id)];
    return words.join(' ').toLowerCase().includes(filters.query);
  }

  function updateYearOptions() {
    const element = $('#library-year');
    const selected = element.value;
    const years = new Set(catalog.cases.map(year));
    const hasUnknown = years.delete('');
    element.replaceChildren(new Option('全部年份', ''),
      ...[...years].sort().reverse().map(value => new Option(value + ' 年', value)));
    if (years.size && hasUnknown) element.add(new Option('未记录年份', 'unknown'));
    element.hidden = !years.size;
    if (Array.from(element.options).some(option => option.value === selected)) element.value = selected;
  }

  function pageState(view) {
    if (view === 'library') return { ...libraryFilters(), query: $('#library-case-search').value, page: catalog.page, listScroll: $('#library-case-list').scrollTop };
    return { stage: review.stage, limit: review.limit, channel: $('#export-channel').value, query: $('#review-search').value, sort: $('#review-sort').value };
  }

  function showCaseCount(total) {
    const count = $('#nav-case-count');
    count.textContent = total;
    count.hidden = false;
  }

  async function loadCatalog(saved) {
    const request = ++catalog.request;
    const beforeLoad = { year: $('#library-year').value, kind: $('#library-kind').value };
    if (saved && 'query' in saved) {
      $('#library-case-search').value = saved.query;
      catalog.status = saved.status || '';
      catalog.page = saved.page || 0;
      for (const button of $$('#catalog-statuses [data-catalog-status]')) {
        button.setAttribute('aria-pressed', String(button.dataset.catalogStatus === catalog.status));
      }
    }
    const list = $('#library-case-list');
    list.setAttribute('aria-busy', 'true');
    $('#library-case-status').textContent = '正在读取案例…';
    try {
      const [data] = await Promise.all([getJson('/api/cases'), loadCategories(), loadProducts()]);
      if (request !== catalog.request) return;
      catalog.cases = data.cases;
      catalog.loaded = true;
      showCaseCount(data.cases.length);
      const kinds = new Set(data.cases.flatMap(categoryIds));
      $('#library-summary').textContent = `共 ${data.cases.length} 条案例 · ${kinds.size} 个种类`;
      updateYearOptions();
      if (saved && 'query' in saved) {
        for (const key of ['year', 'kind']) {
          const select = $('#library-' + key);
          if (select.value !== beforeLoad[key]) continue;
          select.value = saved[key] || '';
          if (select.selectedIndex < 0) select.selectedIndex = 0;
        }
      }
      renderCatalog();
      if (catalog.returnCaseId && $('#view-library').classList.contains('active-view')) {
        const action = list.querySelector(`[data-open-case="${CSS.escape(catalog.returnCaseId)}"]`);
        focusCatalog(action || $('#library-case-search'));
        catalog.returnCaseId = '';
      }
    } catch {
      if (request !== catalog.request) return;
      $('#library-summary').textContent = catalog.loaded ? '更新失败，当前显示上次读取的记录' : '案例库读取失败';
      $('#library-case-status').innerHTML = '读取失败。<button type="button" class="text-button" id="retry-catalog-load">重新读取</button>';
      $('#retry-catalog-load').onclick = loadCatalog;
      if (!catalog.loaded) {
        list.innerHTML = '<div class="workspace-empty"><button type="button" class="button button-quiet" data-catalog-retry>重新读取</button></div>';
      }
    } finally {
      if (request === catalog.request) list.setAttribute('aria-busy', 'false');
    }
  }

  function focusCatalog(control) {
    control.focus({ preventScroll: true });
    control.scrollIntoView({ block: 'nearest' });
  }

  function renderCatalogPagination(totalPages) {
    const nav = $('#catalog-pagination');
    nav.hidden = totalPages <= 1;
    if (nav.hidden) {
      nav.replaceChildren();
      return;
    }
    const current = catalog.page + 1;
    const pages = [...new Set([1, current - 1, current, current + 1, totalPages])]
      .filter(page => page >= 1 && page <= totalPages);
    nav.innerHTML = `
      <button type="button" data-page="${current - 1}" ${current === 1 ? 'disabled' : ''}>上一页</button>
      ${pages.map((page, index) => `
        ${index && page > pages[index - 1] + 1 ? '<span class="catalog-page-number" aria-hidden="true">…</span>' : ''}
        <button type="button" class="catalog-page-number" data-page="${page}" aria-label="第 ${page} 页" ${page === current ? 'aria-current="page"' : ''}>${page}</button>
      `).join('')}
      <span class="catalog-page-summary">第 ${current} / ${totalPages} 页</span>
      <button type="button" data-page="${current + 1}" ${current === totalPages ? 'disabled' : ''}>下一页</button>`;
  }

  function renderCatalog() {
    const { status: selectedStatus, ...filters } = libraryFilters();
    const eligible = catalog.cases.filter(entry => matches(entry, filters));
    const counts = { '': eligible.length, enrichment: 0, draft: 0, pending: 0, approved: 0, revoked: 0 };
    for (const entry of eligible) counts[status(entry)]++;
    for (const button of $$('#catalog-statuses [data-catalog-status]')) {
      button.querySelector('[data-status-count]').textContent = counts[button.dataset.catalogStatus];
    }
    const rows = selectedStatus ? eligible.filter(entry => status(entry) === selectedStatus) : eligible;
    catalog.enrichment = rows.filter(entry => reviewStage(entry) === 'enrichment');
    const next = catalog.enrichment[0];
    $('#next-case').hidden = !next;
    $('#start-enrichment').disabled = !next;
    if (next) {
      $('#queue-heading').textContent = '待补录队列 · ' + catalog.enrichment.length + ' 条';
      $('#queue-title').textContent = next.title || '未命名案例';
      $('#queue-fields').textContent = '待补 ' + missingFields(next.intake || {}).join('、');
    }
    $('#clear-library-filters').hidden = !selectedStatus && !Object.values(filters).some(Boolean);
    const totalPages = Math.ceil(rows.length / pageSize);
    catalog.page = Math.min(catalog.page, Math.max(0, totalPages - 1));
    const offset = catalog.page * pageSize;
    const end = Math.min(offset + pageSize, rows.length);
    $('#library-case-status').textContent = rows.length ? `第 ${offset + 1}–${end} 条 · 共 ${rows.length} 条` : '共 0 条';
    renderCatalogPagination(totalPages);
    const list = $('#library-case-list');
    if (!rows.length) {
      list.innerHTML = catalog.cases.length
        ? '<div class="surface-empty"><strong>没有匹配的案例</strong><p>试试其他关键词或筛选条件。</p><button type="button" class="button button-quiet" data-reset-catalog>清除筛选</button></div>'
        : '<div class="surface-empty"><strong>还没有案例记录</strong><p>从一段文字或一张照片开始建立草稿。</p><button type="button" class="button button-primary" data-create-case>录入新案例</button></div>';
      return;
    }
    const pageRows = rows.slice(offset, end);
    const showYear = rows.some(entry => year(entry));
    list.innerHTML = `
      <table class="catalog-table" role="table" aria-label="案例列表">
        <thead role="rowgroup"><tr role="row">
          <th scope="col" role="columnheader">案例</th><th class="catalog-concern" scope="col" role="columnheader">主要困扰</th>
          ${showYear ? '<th class="catalog-year" scope="col" role="columnheader">年份</th>' : ''}
          <th class="catalog-kind" scope="col" role="columnheader">种类</th><th class="catalog-state" scope="col" role="columnheader">状态</th>
          <th class="catalog-action" scope="col" role="columnheader">操作</th>
        </tr></thead>
        <tbody role="rowgroup">
        ${pageRows.map(entry => {
          const ids = categoryIds(entry);
          const sourceName = entry.source?.originalFileName || '';
          const concern = String(entry.profile?.concern || '').trim();
          const caseYear = year(entry);
          const caseStatus = status(entry);
          const materialCount = entry.sourceImages?.length || 0;
          const title = escapeHtml(entry.title || '未命名案例');
          return `<tr role="row">
            <td class="catalog-case" role="cell"><button type="button" class="case-title-link" data-open-case="${escapeHtml(entry.id)}">${title}</button><small title="${escapeHtml(sourceName)}">${materialCount ? materialCount + ' 张图片' : '文字案例'}${sourceName ? ' · ' + escapeHtml(sourceName) : ''}</small></td>
            <td class="catalog-concern" role="cell" title="${escapeHtml(concern)}">${escapeHtml(concern || '—')}</td>
            ${showYear ? `<td class="catalog-year" role="cell">${caseYear || '<span aria-label="未记录年份">—</span>'}</td>` : ''}
            <td class="catalog-kind" role="cell" title="${escapeHtml(ids.map(id => categories.get(id) || id).join('、'))}">${escapeHtml(categoryName(entry))}${ids.length > 1 ? ` <small aria-label="另有 ${ids.length - 1} 个种类">+${ids.length - 1}</small>` : ''}</td>
            <td class="catalog-state" role="cell"><span class="case-state" data-status="${caseStatus}">${statusLabels[caseStatus]}</span></td>
            <td class="catalog-action" role="cell"><button type="button" class="text-button catalog-open" data-open-case="${escapeHtml(entry.id)}" aria-label="编辑 ${title}">编辑</button></td>
          </tr>`;
        }).join('')}
        </tbody>
      </table>`;
    list.scrollTop = 0;
  }

  function filterCatalog() {
    catalog.page = 0;
    catalog.returnCaseId = '';
    for (const button of $$('#catalog-statuses [data-catalog-status]')) {
      button.setAttribute('aria-pressed', String(button.dataset.catalogStatus === catalog.status));
    }
    if (catalog.loaded) renderCatalog();
  }

  async function loadReview(saved) {
    if (saved && 'stage' in saved) {
      review.stage = saved.stage;
      review.limit = saved.limit || 6;
      $('#review-search').value = saved.query || '';
      $('#export-channel').value = saved.channel || 'app';
      $('#review-sort').value = saved.sort || '';
    }
    const request = ++review.request;
    const message = $('#review-message');
    review.loaded = false;
    renderReview();
    message.hidden = false;
    message.textContent = '正在读取案例…';
    $('#review-summary').textContent = '正在读取渠道授权情况…';
    try {
      const channel = $('#export-channel').value;
      const [data] = await Promise.all([getJson('/api/cases?include=exportEligibility&channel=' + channel), loadCategories()]);
      if (request !== review.request) return;
      review.cases = data.cases;
      showCaseCount(data.cases.length);
      review.canReview = data.canReview;
      $('#review-summary').textContent = data.canReview ? '可按渠道核对授权并导出案例目录。' : '当前为查看模式，审核与导出需要审核人身份。';
      const sort = $('#review-sort');
      const yearOption = sort.querySelector('[value="year"]');
      yearOption.hidden = !review.cases.some(entry => year(entry));
      yearOption.disabled = yearOption.hidden;
      if (yearOption.hidden && sort.value === 'year') sort.value = '';
      review.loaded = true;
      renderReview();
      if (review.returnCaseId && $('#view-review').classList.contains('active-view')) {
        const action = $('#review-list').querySelector(`[data-review-case="${CSS.escape(review.returnCaseId)}"]`);
        focusCatalog(action || $('#review-list-title'));
        review.returnCaseId = '';
      }
    } catch {
      if (request !== review.request) return;
      $('#review-summary').textContent = '未能更新渠道授权情况。';
      message.textContent = '处理清单读取失败。';
      $('#review-retry').hidden = false;
    }
  }

  function renderReview() {
    const stage = review.stage;
    const query = $('#review-search').value.trim().toLowerCase();
    const sort = $('#review-sort').value;
    const cases = review.loaded ? review.cases : [];
    const matching = cases.filter(entry => matches(entry, { query }));
    const groups = { enrichment: [], pending: [], exportable: [], restricted: [], revoked: [] };
    for (const entry of matching) groups[reviewStage(entry)].push(entry);
    review.visible = groups[stage];
    if (sort === 'year') review.visible.sort((a, b) => year(b).localeCompare(year(a)));
    if (sort === 'kind') review.visible.sort((a, b) => categoryName(a).localeCompare(categoryName(b), 'zh-CN'));
    for (const button of $$('#workboard-stages [data-review-stage]')) {
      const key = button.dataset.reviewStage;
      button.querySelector('[data-review-count]').textContent = review.loaded ? groups[key].length : '—';
      button.setAttribute('aria-pressed', String(stage === key));
      button.disabled = !review.loaded;
    }
    $('#review-list-title').textContent = `${reviewLabels[stage]}案例`;
    const message = $('#review-message');
    if (review.loaded) message.textContent = query ? '没有符合搜索条件的案例。' : `暂无${reviewLabels[stage]}案例。`;
    message.hidden = review.visible.length > 0;
    $('#review-retry').hidden = true;
    const rows = review.visible.slice(0, review.limit);
    $('#review-list').innerHTML = rows.map(entry => {
      const title = escapeHtml(entry.title || '未命名案例');
      const concern = entry.profile?.concern || '';
      const source = entry.source?.originalFileName || '';
      const caseYear = year(entry);
      const scopes = entry.review?.scopes;
      const authorization = formatScopes(scopes) || '尚未确认';
      const action = stage === 'enrichment' ? '补录' : (stage === 'pending' && review.canReview ? '核对审核' : '查看案例');
      const missing = [...new Set([...missingFields(entry.intake || {}), ...sourceMissingFields(entry)])];
      const missingLabel = missing.length > 3 ? missing.slice(0, 3).join('、') + '等 ' + missing.length + ' 项' : missing.join('、');
      return `<li class="workboard-case">
        <div class="workboard-case-copy">
          <strong>${title}</strong>
          ${concern && concern !== entry.title ? `<p>${escapeHtml(concern)}</p>` : ''}
          <small>${escapeHtml(source || entry.id)}</small>
        </div>
        <div class="workboard-case-meta">
          ${stage === 'enrichment' ? `<span class="review-missing">待补 · ${escapeHtml(missingLabel || '来源核对')}</span>` : `<span>文字授权 · ${escapeHtml(authorization)}</span>`}
          <small>${caseYear ? caseYear + ' 年 · ' : ''}${escapeHtml(categoryName(entry))}</small>
        </div>
        <button type="button" class="text-button" data-review-case="${escapeHtml(entry.id)}" aria-label="${action} ${title}">${action}</button>
      </li>`;
    }).join('');
    $('#review-footer').hidden = !rows.length;
    $('#review-range').textContent = `显示 ${rows.length} 条 · 共 ${review.visible.length} 条`;
    $('#review-more').hidden = rows.length >= review.visible.length;
    updateExportButton();
  }

  function updateExportButton() {
    const button = $('#export-button');
    $('#export-channel').disabled = review.exporting;
    button.disabled = review.exporting || !review.loaded || !review.cases.some(entry => entry.exportEligible);
    const count = review.loaded ? review.cases.filter(entry => entry.exportEligible).length : 0;
    button.textContent = review.exporting ? '正在导出…' : (count ? `导出全部 ${count} 条` : '导出已审核案例');
  }

  async function exportCases() {
    if ($('#export-button').disabled) return;
    review.exporting = true;
    updateExportButton();
    try {
      const result = await getJson('/api/export', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ channel: $('#export-channel').value }) });
      if (!result.count) {
        toast('当前没有可导出的已审核案例', 'error');
        loadReview();
        return;
      }
      const blob = new Blob([JSON.stringify(result)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'reviewed-cases.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast(`已导出 ${result.count} 条案例`, 'success');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      review.exporting = false;
      updateExportButton();
    }
  }

  async function openQueue(caseId, options = {}) {
    const { fromCatalog = false, reviewCaseIds = null } = options;
    returnView = options.origin || (reviewCaseIds && !options.fromEnrichment ? 'review' : 'library');
    const destinations = { home: '首页', review: '处理清单', library: '案例库', inbox: '收件箱', duplicates: '重复复核', upload: '录入页' };
    $('#editor-return').textContent = '返回' + destinations[returnView];
    resetEvidence();
    const request = ++queue.request;
    edit.entry = null;
    edit.id = caseId || '';
    $('#editor-content').hidden = true;
    $('#editor-case-status').hidden = true;
    $('#editor-case-id').textContent = '';
    $('#editor-source').hidden = true;
    $('#toggle-editor-evidence').hidden = true;
    $('#open-review-form').hidden = true;
    $('#editor-title').textContent = '整理案例';
    $('#editor-load-message').hidden = false;
    $('#editor-load-message').textContent = '正在读取案例…';
    queue.cases = [];
    queue.visible = [];
    setSaveState('');
    queue.scope = fromCatalog ? (options.filters || libraryFilters()) : null;
    queue.reviewOrder = reviewCaseIds && new Map(reviewCaseIds.map((id, index) => [id, index]));
    try {
      const [data] = await Promise.all([getJson('/api/cases'), loadCategories(), loadProducts()]);
      if (request !== queue.request || !isOrganizing()) return;
      queue.cases = data.cases;
      showCaseCount(data.cases.length);
      updateQueue();
      await selectCase(caseId || queue.visible[0]?.id, { force: true });
      if (options.evidence && edit.entry && request === queue.request && isOrganizing()) { showEvidence(true); choosePane('evidence'); }
    } catch {
      if (request !== queue.request || !isOrganizing()) return;
      showEditorRetry(() => openQueue(caseId, options));
    }
  }

  function isOrganizing() {
    return $('#view-organize').classList.contains('active-view');
  }

  function updateQueue() {
    queue.visible = queue.cases.filter(entry =>
      (!queue.scope || matches(entry, queue.scope)) &&
      (!queue.reviewOrder || queue.reviewOrder.has(entry.id)));
    if (queue.reviewOrder) {
      queue.visible.sort((a, b) => queue.reviewOrder.get(a.id) - queue.reviewOrder.get(b.id));
    }
    updateQueueNav();
  }

  function updateQueueNav() {
    const index = queue.visible.findIndex(entry => entry.id === edit.id);
    $('#case-position').textContent = index >= 0 ? `${index + 1} / ${queue.visible.length}` : '';
    $('#case-prev').disabled = edit.busy || !adjacentCase(-1);
    const next = $('#case-next');
    next.disabled = edit.busy || !adjacentCase(1);
    next.type = edit.dirty ? 'submit' : 'button';
    next.textContent = edit.dirty && !next.disabled ? '保存并下一条' : '下一条';
  }

  function canLeave() {
    if (edit.busy || $('#review-form').inert) return false;
    const dialog = $('#review-dialog');
    if (dialog.open) {
      const prompt = $('#leave-dialog');
      $('#leave-dialog-title').textContent = '退出审核确认';
      $('#leave-dialog-copy').textContent = '离开审核会放弃尚未提交的授权选择。';
      prompt.showModal();
      return false;
    }
    if (!edit.dirty) return true;
    const prompt = $('#leave-dialog');
    $('#leave-dialog-title').textContent = '有未保存的修改';
    $('#leave-dialog-copy').textContent = '离开当前案例会放弃尚未保存的修改。';
    prompt.showModal();
    return false;
  }

  function choosePane(pane) {
    $('#editor-content').dataset.pane = pane;
    $$('[data-case-pane]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.casePane === pane)));
  }

  function showEvidence(open) {
    evidence.expanded = open;
    $('#editor-content').toggleAttribute('data-show-evidence', open);
    const button = $('#toggle-editor-evidence');
    button.setAttribute('aria-expanded', String(open));
    button.textContent = open ? '收起原始材料' : '查看原始材料';
  }

  function focusEditorModule(selector, pane = 'fields', focusSelector = 'input, button, select, textarea') {
    choosePane(pane);
    if (pane === 'evidence') showEvidence(true);
    requestAnimationFrame(() => {
      const module = $(selector);
      if (!module) return;
      const target = module.querySelector(focusSelector) || module;
      if (!target.matches('input, button, select, textarea, a, summary') && !target.hasAttribute('tabindex')) target.tabIndex = -1;
      target.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
      target.focus({ preventScroll: true });
    });
  }

  function setSaveState(message, kind = '') {
    const node = $('#editor-save-status');
    node.textContent = message;
    node.dataset.kind = kind;
    $('#open-review-form').disabled = edit.busy || edit.dirty;
    $('#save-draft').disabled = edit.busy || !edit.dirty || !edit.entry;
    fields.disabled = edit.busy || edit.readOnly;
    $('#add-case-media').disabled = edit.busy || edit.readOnly;
    updateQueueNav();
  }

  async function selectCase(caseId, { force = false } = {}) {
    if (!force && caseId === edit.id) return;
    if (!force && !canLeave()) {
      navigation.defer(() => selectCase(caseId, { force: true }));
      return;
    }
    const request = ++edit.request;
    resetEvidence();
    Object.assign(edit, { id: caseId || '', entry: null, dirty: false });
    $('#editor-content').hidden = true;
    $('#editor-case-status').hidden = true;
    $('#editor-case-id').textContent = '';
    $('#editor-source').hidden = true;
    $('#toggle-editor-evidence').hidden = true;
    $('#open-review-form').hidden = true;
    $('#editor-title').textContent = queue.cases.find(entry => entry.id === caseId)?.title || '整理案例';
    const message = $('#editor-load-message');
    message.hidden = false;
    message.textContent = caseId ? '正在读取案例…' : '暂无可整理的案例。';
    setSaveState('');
    if (!caseId) {
      const start = document.createElement('button');
      start.type = 'button';
      start.className = 'text-button';
      start.textContent = '录入新案例';
      start.onclick = () => setView('upload');
      message.append(' ', start);
      return;
    }
    navigation.selectedCase(caseId);
    try {
      const { case: entry, canReview } = await getJson(`/api/cases/${encodeURIComponent(caseId)}`);
      if (request !== edit.request || !isOrganizing()) return;
      edit.entry = entry;
      document.title = (entry.title || '编辑补录') + ' · 肤小宝案例工作台';
      edit.readOnly = entry.reviewVerified && !canReview;
      renderEditor(entry);
      $('#open-review-form').hidden = !canReview;
      message.hidden = true;
      $('#editor-content').hidden = false;
    } catch (error) {
      if (request !== edit.request) return;
      console.error('案例编辑器渲染失败', error?.stack || error);
      if (error.status === 404) {
        $('#editor-title').textContent = '未找到案例';
        message.textContent = '这条案例可能已移除，请返回列表重新选择。';
        return;
      }
      showEditorRetry(() => selectCase(caseId, { force: true }));
    }
  }

  function showEditorRetry(retry) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'text-button';
    button.textContent = '重新读取';
    button.onclick = retry;
    $('#editor-load-message').replaceChildren('案例读取失败。 ', button);
  }

  function renderEditor(entry) {
    updateEditorIdentity(entry);
    getField('title').value = entry.title || '';
    for (const name of profileFields) getField(name).value = entry.profile?.[name] ?? '';
    for (const name of intakeFields) getField(name).value = entry.intake?.[name] || '';
    for (const name of ['gender', 'skinType', 'symptomPattern']) {
      const value = entry.profile?.[name] || '';
      const field = getField(name);
      if (value && ![...field.options].some(option => option.value === value)) field.add(new Option(value + '（历史记录）', value));
    }
    const historicalAge = entry.profile?.age;
    const ageExact = entry.profile?.ageExact ?? (/^\d+$/.test(String(historicalAge || '').trim()) ? historicalAge : '');
    getField('ageExact').value = ageExact;
    const ageRange = getField('ageRange').value;
    if (ageRange && ![...getField('ageRange').options].some(option => option.value === ageRange)) getField('ageRange').add(new Option(ageRange + '（历史记录）', ageRange));
    if (ageExact !== '' && Number.isFinite(Number(ageExact))) getField('ageRange').value = ageRangeFor(Number(ageExact));
    if (!getField('caseDurationDays').value && entry.profile?.duration) getField('caseDurationDays').value = durationMinimum(entry.profile.duration);
    renderProductChoices(entry);
    for (const name of ['productSelections', 'productBundles']) {
      const stored = Array.isArray(entry.intake?.[name]) ? entry.intake[name] : [];
      const selected = name === 'productBundles'
        ? stored.map(value => studioBundles.find(bundle => bundle.id === value || bundle.aliases?.includes(value))?.id || value)
        : stored;
      $$(`[name="${name}"]`, form).forEach(option => { option.checked = selected.includes(option.value); });
    }
    syncBundleProducts();
    const areaSelectionValues = Array.isArray(entry.profile?.areaSelections) && entry.profile.areaSelections.length
      ? entry.profile.areaSelections
      : String(entry.profile?.area || '').split(/[、,，]/);
    const areaValues = [...new Set(areaSelectionValues.map(value => String(value).trim()).filter(Boolean))];
    const areaOptions = $('#area-selection-options');
    $$('.historical-area-choice', areaOptions).forEach(option => option.remove());
    const knownAreaValues = new Set($$('[name="areaSelections"]', areaOptions).map(option => option.value));
    for (const value of areaValues) {
      if (knownAreaValues.has(value)) continue;
      const label = document.createElement('label');
      label.className = 'choice-card historical-area-choice';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.name = 'areaSelections';
      input.value = value;
      input.checked = true;
      const span = document.createElement('span');
      span.textContent = `${value}（历史记录）`;
      label.append(input, span);
      areaOptions.append(label);
      knownAreaValues.add(value);
    }
    $$('[name="areaSelections"]', form).forEach(option => { option.checked = areaValues.includes(option.value); });
    getField('outcomeSummary').value = entry.outcome?.summary || '';
    getField('adverseEvents').value = entry.outcome?.adverseEvents || '';
    getField('caseYear').value = year(entry);
    fieldSources.load(entry.intake?.excerptSources);

    const ids = categoryIds(entry);
    const visible = new Set(categoryGroups.flatMap(([, groupIds]) => groupIds).filter(id => categories.has(id)));
    const extra = ids.filter(id => !visible.has(id));
    const groups = extra.length ? [...categoryGroups, ['其他已有种类', extra]] : categoryGroups;
    $('#edit-category-options').innerHTML = groups.map(([label, options]) => `
      <fieldset class="category-options"><legend>${escapeHtml(label)}</legend><div class="category-card-grid">
        ${options.filter(id => categories.has(id) || extra.includes(id)).map(id => `
          <label class="category-card"><input type="checkbox" name="categoryIds" value="${escapeHtml(id)}" ${ids.includes(id) ? 'checked' : ''} />
            <span>${escapeHtml(categories.get(id) || id)}</span><i aria-hidden="true">✓</i></label>`).join('')}</div>
      </fieldset>`).join('');
    $('.case-kinds').open = false;
    updateCategorySummary();
    choosePane('fields');
    showEvidence(evidence.expanded);
    $('#toggle-editor-evidence').hidden = false;
    $('.editor-fields').scrollTop = 0;
    $('.editor-evidence').scrollTop = 0;
    $('#timeline-panel').open = false;
    evidence.index = 0;
    evidence.mode = entry.ocr?.text || entry.startingSituation || !entry.sourceImages?.length ? 'text' : 'images';
    updateMissingFields();
    updateAreaValue();
    updateConditionalFields();
    updateEditorGlance(entry);
    renderEvidence();
    loadEditLog(entry.id);
    setSaveState(edit.readOnly ? '只读 · 修改需要审核人权限' : '');
  }

  function updateEditorIdentity(entry) {
    $('#editor-title').textContent = entry.title || '未命名案例';
    const badge = $('#editor-case-status');
    const state = status(entry);
    badge.textContent = statusLabels[state];
    badge.dataset.status = state;
    badge.hidden = false;
    const workbookIds = entry.integration?.workbookCaseIds || entry.source?.workbookCaseIds || [];
    $('#editor-case-id').textContent = [entry.id, ...workbookIds].join(' · ');
    const source = $('#editor-source');
    source.textContent = entry.source?.originalFileName || '';
    source.hidden = !source.textContent;
  }

  function updateEditorGlance(entry = edit.entry) {
    if (!entry) return;
    const state = status(entry);
    const area = getField('area')?.value.trim() || entry.profile?.area || '未记录';
    const selectedIds = $$('[name="productSelections"]:checked', form).map(input => input.value);
    const productIds = selectedIds.length ? selectedIds : (Array.isArray(entry.intake?.productSelections) ? entry.intake.productSelections : []);
    const productNames = productIds.map(id => products.find(product => product.id === id)?.name || id).filter(Boolean);
    const selectedBundleIds = $$('[name="productBundles"]:checked', form).map(input => input.value);
    const bundleNames = selectedBundleIds.map(id => studioBundles.find(bundle => bundle.id === id || bundle.aliases?.includes(id))?.name || products.find(product => product.id === id)?.name || id).filter(Boolean);
    const materials = [];
    if (entry.sourceImages?.length) materials.push(`${entry.sourceImages.length} 张图片`);
    if (entry.ocr?.text || entry.startingSituation || entry.submissionIds?.length) materials.push('有文字记录');
    $('#glance-status').textContent = statusLabels[state] || state;
    $('#glance-status').dataset.status = state;
    $('#glance-area').textContent = area;
    const selectedNames = [...productNames, ...bundleNames];
    $('#glance-products').textContent = selectedNames.length ? selectedNames.join('、') : '未选择';
    $('#glance-material').textContent = materials.length ? materials.join(' · ') : '暂无材料';
  }

  function updateCategorySummary() {
    const checked = $$('[name="categoryIds"]:checked', form);
    $('#edit-category-summary').textContent = checked.length
      ? checked.map(input => categories.get(input.value) || input.value).join('、')
      : '选择种类';
  }

  function renderProductChoices(entry) {
    const selectedProducts = new Set(Array.isArray(entry.intake?.productSelections) ? entry.intake.productSelections : []);
    const storedBundles = Array.isArray(entry.intake?.productBundles) ? entry.intake.productBundles : [];
    const selectedBundles = new Set(storedBundles);
    const known = new Set(products.map(product => product.id));
    const legacy = [...selectedProducts].filter(id => !known.has(id));
    const grouped = new Map();
    for (const product of products.filter(product => product.kind !== 'bundle')) {
      const family = product.family || '产品';
      if (!grouped.has(family)) grouped.set(family, []);
      grouped.get(family).push(product);
    }
    const options = [...grouped].map(([family, items]) => `<div class="product-family"><strong>${escapeHtml(family)}</strong><div class="choice-cards">${items.map(product => `<label class="choice-card product-choice"><input type="checkbox" name="productSelections" value="${escapeHtml(product.id)}" ${selectedProducts.has(product.id) ? 'checked' : ''}><img src="./product-media/${encodeURIComponent(product.id)}.webp" alt="" loading="lazy"><span>${escapeHtml(product.name)}<small>${product.spec ? escapeHtml(product.spec) : '规格未说明'}</small></span></label>`).join('')}</div></div>`);
    for (const id of legacy) options.push(`<label class="choice-card"><input type="checkbox" name="productSelections" value="${escapeHtml(id)}" checked><span>${escapeHtml(id)} · 历史记录</span></label>`);
    $('#product-selection-options').innerHTML = options.length ? options.join('') : '<p class="field-hint">当前资料中还没有可用的产品名称，请在核验 SKU 中填写并保存。</p>';
    const catalogBundleIds = new Set(studioBundles.map(bundle => bundle.id));
    const bundles = [...studioBundles, ...products.filter(product => product.kind === 'bundle' && !catalogBundleIds.has(product.id))];
    const knownBundleIds = new Set(bundles.flatMap(bundle => [bundle.id, ...(bundle.aliases || [])]));
    const bundleOptions = bundles.map(bundle => {
      const memberNames = (bundle.productIds || []).map(id => products.find(product => product.id === id)?.name || id).filter(Boolean);
      const description = bundle.description || (memberNames.length ? `包含：${memberNames.join('、')}` : '已登记的产品组合');
      const checked = selectedBundles.has(bundle.id) || (bundle.aliases || []).some(alias => selectedBundles.has(alias));
      const guide = bundle.image ? `<details class="bundle-guide"><summary>查看组合说明图</summary><figure><img src="${escapeHtml(bundle.image)}" alt="${escapeHtml(bundle.name)}使用方法说明图" loading="lazy"><figcaption>${escapeHtml(bundle.hint || '组合使用说明')}</figcaption></figure></details>` : '';
      return `<div class="bundle-option"><label class="choice-card bundle-choice"><input type="checkbox" name="productBundles" value="${escapeHtml(bundle.id)}" ${checked ? 'checked' : ''}><span><strong>${escapeHtml(bundle.name)}</strong><small>${escapeHtml(description)}</small></span></label>${guide}</div>`;
    }).join('');
    const legacyBundles = [...selectedBundles].filter(id => !knownBundleIds.has(id));
    const legacyOptions = legacyBundles.map(id => `<label class="choice-card bundle-choice"><input type="checkbox" name="productBundles" value="${escapeHtml(id)}" checked><span><strong>${escapeHtml(id)}</strong><small>历史记录</small></span></label>`).join('');
    $('#product-bundle-options').innerHTML = bundleOptions || legacyOptions ? bundleOptions + legacyOptions : '<p class="field-hint">当前没有已登记的产品组合。确认组合后可在产品目录中新增。</p>';
  }

  function syncBundleProducts() {
    const selectedBundleIds = new Set($$('[name="productBundles"]:checked', form).map(input => input.value));
    const selectedProductIds = new Set(studioBundles
      .filter(bundle => selectedBundleIds.has(bundle.id) || (bundle.aliases || []).some(alias => selectedBundleIds.has(alias)))
      .flatMap(bundle => bundle.productIds || []));
    if (!selectedProductIds.size) return;
    $$('[name="productSelections"]', form).forEach(input => {
      if (selectedProductIds.has(input.value)) input.checked = true;
    });
  }

  function selectedValues(name) {
    return $$(`[name="${name}"]:checked`, form).map(option => option.value);
  }

  function updateConditionalFields() {
    for (const name of ['skinType', 'symptomPattern']) {
      const row = document.querySelector(`[data-other-for="${name}"]`);
      if (row) row.hidden = getField(name).value !== '其他';
    }
    const areaOther = document.querySelector('[data-other-for="area"]');
    if (areaOther) areaOther.hidden = !$$('[name="areaSelections"]:checked', form).some(option => option.value === '其他');
  }

  function updateAreaValue() {
    const values = selectedValues('areaSelections');
    getField('area').value = values.filter(area => area !== '其他').concat(getField('areaOther').value.trim()).filter(Boolean).join('、');
  }

  function renderEvidence() {
    evidence.disposeGallery?.();
    evidence.disposeGallery = null;
    const { entry } = edit;
    evidence.excerpt = '';
    $('#append-excerpt').disabled = true;
    $('#excerpt-tools').hidden = edit.readOnly || evidence.mode === 'images';
    const images = entry.sourceImages || [];
    const source = $('#open-case-source');
    const legacyWord = entry.ocr?.status === 'word-text-extracted' && /\.docx$/i.test(entry.source?.originalFileName || '');
    source.hidden = !entry.source?.docxSha256 && !legacyWord;
    source.href = `/api/cases/${encodeURIComponent(entry.id)}/source`;
    $('#evidence-show-word').hidden = source.hidden;
    $('#evidence-image-label').textContent = images.length ? '图片' : '无图';
    $('#evidence-image-count').textContent = images.length || '';
    for (const mode of ['text', 'word', 'images']) {
      $(`#evidence-show-${mode}`).setAttribute('aria-pressed', String(evidence.mode === mode));
    }
    const body = $('#evidence-body');
    body.replaceChildren();
    const addText = (value, source, label) => {
      const text = document.createElement('p');
      text.className = 'evidence-text';
      text.textContent = value;
      if (source) { text.dataset.source = source; text.dataset.label = label; }
      body.append(text);
      return text;
    };
    if (evidence.mode === 'word') {
      if (evidence.word) {
        const { text, images: embedded, unsupported } = evidence.word;
        if (text) addText(text, 'word', 'Word 正文');
        else addText('这份 Word 没有可摘录的正文。');
        if (embedded.length) {
          const heading = document.createElement('h3');
          heading.className = 'source-subheading';
          heading.textContent = '整份 Word 的内嵌图片 · ' + embedded.length + ' 张';
          body.append(heading);
          evidence.disposeGallery = mountGallery(body, embedded, evidence.wordIndex, index => { evidence.wordIndex = index; });
        }
        if (unsupported) addText('另有 ' + unsupported + ' 张图片需要下载 Word 原件查看。');
      } else {
        addText('正在读取 Word 正文与图片目录…').setAttribute('role', 'status');
        if (!evidence.controller) readWord(entry.id);
      }
    } else if (evidence.mode === 'images') {
      if (images.length) evidence.disposeGallery = mountGallery(body, images, evidence.index, index => { evidence.index = index; }, { onDelete: edit.readOnly ? null : deleteMedia });
      else addText('无图，此案例尚未关联原图。');
    } else {
      const parts = evidence.submissionText?.parts || [];
      if (entry.ocr?.text) addText(entry.ocr.text, 'ocr', '案例原文');
      else if (evidence.target?.source === 'case' || !parts.some(part => part.kind === 'text')) {
        if (entry.startingSituation) addText(entry.startingSituation, 'case', '案例原文');
      }
      for (const part of parts) {
        if (part.kind === 'note' || parts.length > 1) {
          const heading = document.createElement('h3');
          heading.className = 'source-subheading';
          heading.textContent = part.label;
          body.append(heading);
        }
        addText(part.text, part.source, part.label);
      }
      if (!body.childNodes.length) addText('暂无文字材料。');
      if (evidence.submissionText?.failed) {
        const retry = document.createElement('button');
        retry.type = 'button';
        retry.className = 'text-button';
        retry.textContent = '完整收件材料读取失败，重试';
        retry.onclick = () => { evidence.submissionText = null; renderEvidence(); };
        body.append(retry);
      } else if (!entry.ocr?.text && entry.submissionIds?.length && !evidence.submissionText && !evidence.submissionRequest) {
        readSubmissionText(entry);
      }
    }
    if (evidence.target && !evidence.submissionRequest && !(evidence.mode === 'word' && evidence.word === null)) {
      if (!highlightSource(body, evidence.target)) {
        const notice = document.createElement('p');
        notice.className = 'source-notice';
        notice.setAttribute('role', 'status');
        notice.textContent = '当前材料中未能定位这段摘录，请核对原件。';
        body.prepend(notice);
      }
      evidence.target = null;
    }
    const timeline = Array.isArray(entry.timeline) ? entry.timeline : [];
    $('#timeline-panel').hidden = !timeline.length && !entry.intake?.followUpDate && !entry.intake?.followUpQuote;
    const followUp = entry.intake?.followUpDate || entry.intake?.followUpQuote
      ? [{ date: entry.intake.followUpDate, label: '回访记录', quote: entry.intake.followUpQuote }]
      : [];
    $('#timeline-content').innerHTML = [...timeline, ...followUp].map(item => `<article><strong>${escapeHtml(item.label || '原件摘录')}</strong>
      ${item.date ? `<time>${escapeHtml(item.date)}</time>` : ''}
      ${item.sourcePosition != null ? `<small>原文位置 ${escapeHtml(item.sourcePosition)}</small>` : ''}
      <p class="evidence-text">${escapeHtml(item.quote || '')}</p></article>`).join('');
  }

  async function deleteMedia(index) {
    if (!edit.entry || edit.busy || edit.readOnly) return;
    if (!arguments[1]) {
      edit.pendingPromptAction = () => deleteMedia(index, true);
      $('#leave-dialog-title').textContent = '删除这张图片？';
      $('#leave-dialog-copy').textContent = '图片会从案例展示中移除，底层文件和修改记录仍会保留。';
      $('#leave-confirm').textContent = '删除图片';
      $('#leave-dialog').showModal();
      return;
    }
    edit.busy = true;
    setSaveState('正在删除图片…');
    try {
      const result = await getJson(`/api/cases/${encodeURIComponent(edit.entry.id)}/media/${index}`, { method: 'DELETE' });
      edit.entry = result.case;
      queue.cases = queue.cases.map(item => item.id === edit.entry.id ? edit.entry : item);
      evidence.index = Math.max(0, Math.min(index, (edit.entry.sourceImages?.length || 1) - 1));
      renderEvidence();
      toast('图片已删除', 'success');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      edit.busy = false;
      setSaveState(edit.dirty ? '有未保存的修改' : '已保存', edit.dirty ? 'dirty' : '');
    }
  }

  function resetEvidence() {
    evidence.target = null;
    evidence.selection = null;
    evidence.submissionRequest?.abort();
    evidence.submissionRequest = null;
    evidence.submissionText = null;
    evidence.controller?.abort();
    evidence.controller = null;
    evidence.word = null;
    evidence.wordIndex = 0;
    evidence.disposeGallery?.();
    evidence.disposeGallery = null;
    evidence.excerpt = '';
  }

  async function readSubmissionText(entry) {
    const controller = new AbortController();
    evidence.submissionRequest = controller;
    const sourceIds = new Set(entry.sourceItemIds || []);
    const parts = [];
    try {
      for (const id of new Set(entry.submissionIds)) {
        const { submission } = await getJson(`/api/submissions/${encodeURIComponent(id)}`, { signal: controller.signal });
        const exclusive = submission.caseIds?.length === 1 && submission.caseIds[0] === entry.id;
        for (const [index, item] of (submission.items || []).entries()) {
          if ((sourceIds.has(item.id) || (!sourceIds.size && exclusive)) && item.text?.trim()) {
            parts.push({ kind: 'text', source: 'item/' + id + '/' + item.id, label: '收件材料 ' + (index + 1), text: item.text });
          }
        }
        if (exclusive && submission.note?.trim() && !parts.some(part => part.text === submission.note)) {
          parts.push({ kind: 'note', source: 'note/' + id, label: '收件说明', text: submission.note });
        }
      }
      if (!controller.signal.aborted) evidence.submissionText = { parts };
    } catch {
      if (!controller.signal.aborted) evidence.submissionText = { failed: true };
    } finally {
      if (controller === evidence.submissionRequest) {
        evidence.submissionRequest = null;
        if (evidence.mode === 'text') renderEvidence();
      }
    }
  }

  async function readWord(caseId) {
    const controller = new AbortController();
    evidence.controller = controller;
    try {
      const preview = await loadWordPreview(caseId, controller.signal);
      if (controller.signal.aborted || edit.id !== caseId) return;
      evidence.word = preview;
      if (evidence.mode === 'word') renderEvidence();
    } catch (error) {
      if (controller.signal.aborted || edit.id !== caseId || evidence.mode !== 'word') return;
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'text-button';
      retry.textContent = '重新读取';
      retry.onclick = renderEvidence;
      $('#evidence-body').replaceChildren(error instanceof TypeError ? '连接中断，Word 读取失败。 ' : error.message + ' ', retry);
    } finally {
      if (controller === evidence.controller) evidence.controller = null;
    }
  }

  async function loadEditLog(caseId) {
    const target = $('#edit-log-content');
    target.innerHTML = '<p class="case-id">正在读取修改记录…</p>';
    try {
      const { logs } = await getJson(`/api/cases/${encodeURIComponent(caseId)}/log`);
      if (!logs.length) { target.innerHTML = '<p class="case-id">暂无修改记录。</p>'; return; }
      target.innerHTML = logs.map(log => `<article><strong>${escapeHtml(log.userName || log.userId || '当前用户')}</strong><time>${escapeHtml(new Date(log.changedAt).toLocaleString('zh-CN'))}</time><small>${escapeHtml(log.action || 'update')} · ${escapeHtml((log.changes || []).map(change => change.field).join('、'))}</small></article>`).join('');
    } catch { target.innerHTML = '<p class="case-id">修改记录暂时无法读取。</p>'; }
  }

  function captureExcerpt() {
    const selection = window.getSelection();
    if (!selection?.rangeCount) return;
    const selected = readSelectedSource(selection.getRangeAt(0));
    if (selected || !$('#excerpt-tools').contains(document.activeElement)) {
      evidence.selection = selected;
      evidence.excerpt = selected?.quote || '';
    }
    $('#append-excerpt').disabled = edit.busy || !evidence.excerpt;
  }

  function appendExcerpt() {
    if (!edit.entry || edit.readOnly || edit.busy || !evidence.excerpt || !evidence.selection) return;
    const field = getField($('#excerpt-target').value);
    field.value += (field.value.trim() ? '\n' : '') + evidence.excerpt;
    fieldSources.record(field.name, evidence.selection);
    choosePane('fields');
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
    evidence.excerpt = '';
    $('#append-excerpt').disabled = true;
  }

  function updateMissingFields() {
    const missing = missingFields({ followUpDate: getField('followUpDate').value });
    const sourceMissing = sourceMissingFields(edit.entry);
    const message = $('#editor-missing');
    message.hidden = edit.readOnly || (!missing.length && !sourceMissing.length);
    message.replaceChildren();
    if (message.hidden) return;
    if (missing.length) message.append('待补字段');
    for (const label of missing) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'text-button';
      button.textContent = label;
      button.onclick = () => getField('followUpDate').focus();
      message.append(button);
    }
    if (sourceMissing.length) {
      const source = document.createElement('span');
      source.className = 'editor-source-missing';
      source.textContent = '来源核对清单 · ' + (sourceMissing.length > 8 ? sourceMissing.slice(0, 8).join('、') + '等 ' + sourceMissing.length + ' 项' : sourceMissing.join('、'));
      message.append(source);
    }
    const sourceSummaries = Array.isArray(edit.entry?.integration?.workbookSummaries) ? edit.entry.integration.workbookSummaries : [];
    for (const summary of sourceSummaries) {
      const detail = document.createElement('details');
      detail.className = 'editor-source-record';
      const heading = document.createElement('summary');
      heading.textContent = 'Excel 原始记录 · ' + (summary.externalCaseId || '未编号');
      detail.append(heading);
      const text = document.createElement('p');
      text.textContent = [summary.originalProduct && '产品：' + summary.originalProduct, summary.originalTime && '时间：' + summary.originalTime, summary.feedbackSummary && '反馈：' + summary.feedbackSummary].filter(Boolean).join(' · ') || 'Excel 中暂无可直接引用的摘要。';
      detail.append(text);
      message.append(detail);
    }
  }

  async function saveCase(event) {
    event.preventDefault();
    if (!edit.entry || !edit.dirty || edit.busy || edit.readOnly) return;
    const { entry } = edit;
    const next = event.submitter?.id === 'case-next' ? adjacentCase(1) : null;
    const value = name => getField(name).value.trim();
    const profile = { ...entry.profile };
    const intake = { ...entry.intake, caseYear: '', followUpDate: '', followUpQuote: '' };
    const outcome = { ...entry.outcome };
    for (const name of profileFields) profile[name] = value(name);
    const areaSelections = selectedValues('areaSelections');
    profile.areaSelections = areaSelections;
    profile.area = areaSelections.filter(area => area !== '其他').concat(value('areaOther')).filter(Boolean).join('、');
    for (const name of intakeFields) intake[name] = value(name);
    intake.productSelections = selectedValues('productSelections');
    intake.productBundles = selectedValues('productBundles');
    const age = value('ageExact');
    if (age && (!/^\d+$/.test(age) || Number(age) > 120)) {
      getField('ageExact').focus();
      setSaveState('准确年龄需填写 0–120 的整数', 'error');
      return;
    }
    for (const name of ['caseDurationDays', 'actualDuration', 'usageCount']) {
      const raw = value(name);
      if (raw && (!/^\d+$/.test(raw) || Number(raw) < 0)) {
        getField(name).focus();
        setSaveState('时长和次数需填写不小于 0 的整数', 'error');
        return;
      }
    }
    outcome.summary = value('outcomeSummary');
    outcome.adverseEvents = value('adverseEvents');
    const completedSourceFields = new Set(entry.intake?.sourceCompletedFields || []);
    for (const [label, fieldName] of Object.entries(sourceFieldControls)) {
      if (value(fieldName)) completedSourceFields.add(label);
      else completedSourceFields.delete(label);
    }
    intake.sourceCompletedFields = [...completedSourceFields];
    const refs = fieldSources.current();
    if (refs.length) intake.excerptSources = refs;
    else delete intake.excerptSources;
    const ids = $$('[name="categoryIds"]:checked', form).map(input => input.value);
    if (!ids.includes(profile.categoryId)) profile.categoryId = ids[0] || '';
    const title = value('title');
    if (!title) {
      getField('title').focus();
      setSaveState('请输入案例标题', 'error');
      return;
    }
    edit.busy = true;
    setSaveState('正在保存…');
    try {
      const result = await getJson(`/api/cases/${encodeURIComponent(entry.id)}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, profile, intake, outcome, categoryIds: ids, expectedUpdatedAt: entry.updatedAt })
      });
      edit.entry = result.case;
      queue.cases = queue.cases.map(item => item.id === edit.entry.id ? edit.entry : item);
      edit.dirty = false;
      fieldSources.load(edit.entry.intake?.excerptSources);
      queue.cases = queue.cases.map(item => item.id === entry.id ? edit.entry : item);
      updateEditorIdentity(edit.entry);
      updateQueue();
      renderEvidence();
      loadEditLog(entry.id);
      setSaveState('已保存');
    } catch (error) {
      const reasons = { 403: '此案例需要审核人权限，修改已保留。', 409: '案例已被更新。请保留自己的修改，重新打开案例后核对。' };
      setSaveState(reasons[error.status] || '保存失败，修改已保留。请重试。', 'error');
    } finally {
      edit.busy = false;
      $('#open-review-form').disabled = edit.dirty;
      $('#save-draft').disabled = !edit.dirty;
      fields.disabled = false;
      $('#add-case-media').disabled = false;
      updateQueueNav();
    }
    if (next && !edit.dirty) await selectCase(next.id);
  }

  async function addMedia(event) {
    const files = [...event.target.files];
    event.target.value = '';
    if (!edit.entry || !files.length || edit.busy) return;
    if (files.length > 8) {
      toast('每次最多补充 8 张图片。', 'error');
      return;
    }
    const { entry } = edit;
    edit.busy = true;
    setSaveState('正在上传图片…');
    let message = edit.dirty ? '有未保存的修改' : '已保存';
    try {
      const media = await Promise.all(files.map(readAsDataUrl));
      const result = await getJson(`/api/cases/${encodeURIComponent(entry.id)}/media`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ files: media })
      });
      edit.entry = result.case;
      queue.cases = queue.cases.map(item => item.id === edit.entry.id ? edit.entry : item);
      evidence.mode = 'images';
      evidence.index = Math.max(0, result.case.sourceImages.length - result.added);
      showEvidence(true);
      renderEvidence();
      toast(`已补充 ${result.added} 张图片`, 'success');
    } catch (error) {
      message = '图片上传失败，请重试。';
      toast(error.message, 'error');
    } finally {
      edit.busy = false;
      setSaveState(message);
    }
  }

  function bind() {
    $('#leave-cancel').onclick = () => { edit.pendingPromptAction = null; $('#leave-dialog').close(); $('#leave-confirm').textContent = '放弃并离开'; };
    $('#leave-confirm').onclick = () => {
      $('#leave-dialog').close();
      if (edit.pendingPromptAction) {
        const action = edit.pendingPromptAction;
        edit.pendingPromptAction = null;
        $('#leave-confirm').textContent = '放弃并离开';
        action();
        return;
      }
      $('#review-dialog').open && $('#review-dialog').close();
      edit.dirty = false;
      navigation.proceedPending();
    };
    for (const id of ['library-year', 'library-kind']) {
      $(`#${id}`).addEventListener('change', filterCatalog);
    }
    $('#catalog-statuses').onclick = event => {
      const button = event.target.closest('[data-catalog-status]');
      if (!button || button.dataset.catalogStatus === catalog.status) return;
      catalog.status = button.dataset.catalogStatus;
      filterCatalog();
    };
    $('#library-case-search').addEventListener('input', filterCatalog);
    $('#start-enrichment').onclick = () => {
      const ids = catalog.enrichment.map(entry => entry.id);
      if (ids.length) setView('organize', { caseId: ids[0], reviewCaseIds: ids, fromEnrichment: true });
    };
    $('#editor-return').onclick = () => navigation.returnTo(returnView);
    document.addEventListener('selectionchange', () => { if (edit.entry && isOrganizing()) captureExcerpt(); });
    $('#append-excerpt').onclick = appendExcerpt;
    $('#clear-library-filters').onclick = () => {
      for (const id of ['library-case-search', 'library-year', 'library-kind']) $(`#${id}`).value = '';
      catalog.status = '';
      filterCatalog();
      $('#library-case-search').focus();
    };
    $('#toggle-catalog-import').onclick = event => {
      const panel = $('#catalog-import');
      panel.hidden = !panel.hidden;
      event.currentTarget.setAttribute('aria-expanded', String(!panel.hidden));
    };
    $('#library-case-list').onclick = event => {
      const button = event.target.closest('button');
      if (!button) return;
      if (button.hasAttribute('data-reset-catalog')) return $('#clear-library-filters').click();
      if (button.hasAttribute('data-create-case')) return setView('upload');
      if (button.hasAttribute('data-catalog-retry')) loadCatalog();
      if (!button.dataset.openCase) return;
      catalog.returnCaseId = button.dataset.openCase;
      setView('organize', { caseId: button.dataset.openCase, fromCatalog: true, filters: libraryFilters() });
      $('#editor-title').focus();
    };
    $('#catalog-pagination').onclick = event => {
      const button = event.target.closest('[data-page]');
      if (!button || button.hasAttribute('aria-current')) return;
      catalog.page = Number(button.dataset.page) - 1;
      renderCatalog();
      $('#library-case-list').focus({ preventScroll: true });
      $('.catalog').scrollIntoView({ block: 'start' });
    };
    $('#toggle-editor-evidence').onclick = () => showEvidence(!$('#editor-content').hasAttribute('data-show-evidence'));
    $$('[data-glance-target]').forEach(button => button.onclick = () => {
      const target = button.dataset.glanceTarget;
      if (target === 'area') focusEditorModule('#area-selection-options', 'fields', 'input:not(:disabled):checked, input:not(:disabled)');
      if (target === 'products') focusEditorModule('#product-selection-options', 'fields', 'input:not(:disabled):checked, input:not(:disabled)');
      if (target === 'evidence') focusEditorModule('#editor-evidence', 'evidence', '.evidence-modes button:not([hidden]), .evidence-actions :is(a, button):not([hidden]), #evidence-body');
    });
    $('#case-prev').onclick = () => navigate(-1);
    $('#case-next').onclick = event => {
      if (!edit.dirty) {
        event.preventDefault();
        navigate(1);
      }
    };
    $$('[data-case-pane]').forEach(button => button.onclick = () => choosePane(button.dataset.casePane));
    for (const mode of ['text', 'word', 'images']) {
      $(`#evidence-show-${mode}`).onclick = () => {
        evidence.target = null;
        evidence.mode = mode;
        renderEvidence();
      };
    }
    $('#add-case-media').onclick = () => $('#case-media-append-input').click();
    $('#case-media-append-input').addEventListener('change', addMedia);
    const markEditorDirty = () => {
      edit.dirty = true;
      fieldSources.render();
      updateCategorySummary();
      updateMissingFields();
      updateEditorGlance();
      setSaveState('有未保存的修改', 'dirty');
    };
    form.addEventListener('input', () => {
      if (document.activeElement?.name === 'ageExact' && /^\d+$/.test(getField('ageExact').value)) getField('ageRange').value = ageRangeFor(Number(getField('ageExact').value));
      markEditorDirty();
    });
    form.addEventListener('change', () => {
      syncBundleProducts();
      updateAreaValue();
      updateConditionalFields();
      markEditorDirty();
    });
    form.addEventListener('submit', saveCase);
    const filterReview = () => {
      review.limit = 6;
      if (review.loaded) renderReview();
    };
    $('#review-search').addEventListener('input', filterReview);
    $('#review-sort').addEventListener('change', filterReview);
    $('#workboard-stages').onclick = event => {
      const button = event.target.closest('[data-review-stage]');
      if (!button || review.stage === button.dataset.reviewStage) return;
      review.stage = button.dataset.reviewStage;
      filterReview();
    };
    $('#review-more').onclick = () => {
      const firstNewIndex = review.limit;
      review.limit += 6;
      renderReview();
      focusCatalog($$('#review-list [data-review-case]')[firstNewIndex]);
    };
    $('#review-list').onclick = event => {
      const button = event.target.closest('[data-review-case]');
      if (!button) return;
      review.returnCaseId = button.dataset.reviewCase;
      setView('organize', { caseId: review.returnCaseId, reviewCaseIds: review.visible.map(entry => entry.id) });
      $('#editor-title').focus();
    };
    $('#review-retry').onclick = loadReview;
    $('#export-button').onclick = exportCases;
    $('#export-channel').onchange = () => { review.limit = 6; loadReview(); };
    const openReview = bindReviewForm({ $, submit: async (entry, review) => {
      const result = await getJson('/api/cases/' + encodeURIComponent(entry.id), {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ review, expectedUpdatedAt: entry.updatedAt })
      });
      edit.entry = result.case;
      queue.cases = queue.cases.map(item => item.id === entry.id ? result.case : item);
      updateEditorIdentity(result.case);
      updateQueue();
      setSaveState('审核已保存');
      toast(review.status === 'revoked' ? '已撤回授权' : '审核已保存', 'success');
    } });
    $('#open-review-form').onclick = () => { if (edit.entry && !edit.dirty) openReview(edit.entry); };
    window.addEventListener('beforeunload', event => {
      if (!edit.dirty && !edit.busy) return;
      event.preventDefault();
      event.returnValue = '';
    });
  }

  function adjacentCase(offset) {
    const index = queue.visible.findIndex(entry => entry.id === edit.id);
    if (index >= 0) return queue.visible[index + offset];
    const position = queue.cases.findIndex(entry => entry.id === edit.id);
    if (position < 0) return;
    const visibleIds = new Set(queue.visible.map(entry => entry.id));
    const candidates = offset < 0 ? queue.cases.slice(0, position).reverse() : queue.cases.slice(position + 1);
    return candidates.find(entry => visibleIds.has(entry.id));
  }

  function navigate(offset) {
    const next = adjacentCase(offset);
    if (next) selectCase(next.id);
  }

  function leave() {
    resetEvidence();
    edit.request += 1;
    queue.request += 1;
    edit.dirty = false;
  }

  return { bind, pageState, loadCatalog, loadReview, openQueue, canLeave, leave };
}
