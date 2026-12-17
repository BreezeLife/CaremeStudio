import { apiFetch } from './session.js';
export function createDuplicateReview({ $, $$, escapeHtml, setView, toast }) {
  const content = $('#duplicate-content');
  const labels = { distinct: '独立案例', duplicate: '确认重复' };
  let candidates = [];
  let stage = 'pending';
  let request = 0;
  const drafts = new Map();
  const comparisons = new Map();
  const busy = new Set();
  const isPending = item => !item.status || item.status === 'pending';

  function imagePanel(entry, side, index) {
    const images = entry.sourceImages || [];
    if (!images.length) return '<p class="compare-no-image">此案例没有图片材料。</p>';
    const position = Math.max(0, Math.min(index, images.length - 1));
    const image = images[position];
    return `<figure class="compare-photo" data-side="${side}" data-position="${position}">
      <img src="${escapeHtml(image.url)}" alt="${escapeHtml(image.alt || entry.title || '案例原始图片')}" />
      <p class="compare-image-error" role="status" hidden>图片未能读取。<button type="button" class="text-button" data-photo-retry>重试</button></p>
      <figcaption><button type="button" class="text-button" data-photo-step="-1" ${position === 0 ? 'disabled' : ''}>上一张</button>
      <span>${position + 1} / ${images.length}</span>
      <button type="button" class="text-button" data-photo-step="1" ${position === images.length - 1 ? 'disabled' : ''}>下一张</button></figcaption>
    </figure>`;
  }

  function casePanel(entry = {}, side, comparison) {
    return `<article class="compare-case">
      <h3>${escapeHtml(entry.title || '未命名案例')}</h3>
      <small>${escapeHtml(entry.source?.originalFileName || entry.id || '')}</small>
      <p>${escapeHtml((entry.startingSituation || entry.profile?.concern || '暂无文字材料。').slice(0, 200))}</p>
      <div><span>${entry.sourceImages?.length || 0} 张图片</span>
      ${entry.id ? `<button type="button" class="text-button" data-compare-case="${escapeHtml(entry.id)}">查看原始材料</button>` : ''}</div>
      ${comparison ? imagePanel(entry, side, comparison[side]) : ''}
    </article>`;
  }

  function render() {
    const pending = candidates.filter(isPending).length;
    $('#duplicate-count').textContent = pending + ' 组待处理 · ' + (candidates.length - pending) + ' 组已处理';
    $$('[data-decision-tab]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.decisionTab === stage)));
    const visible = candidates.filter(item => isPending(item) === (stage === 'pending'));
    content.innerHTML = visible.map(item => {
      const draft = drafts.get(item.id) || {};
      const comparison = comparisons.get(item.id);
      const hasImages = item.caseA?.sourceImages?.length || item.caseB?.sourceImages?.length;
      return `<section class="duplicate-pair" data-pair="${escapeHtml(item.id)}">
        <header><h2>${item.reason?.sameTextHash ? '文字相同的案例' : '疑似重复案例'}</h2><div class="compare-actions">${hasImages ? `<button type="button" class="button button-quiet" data-compare-images aria-expanded="${!!comparison}">${comparison ? '收起图片' : '对照图片'}</button>` : ''}<span>${labels[item.status] || (isPending(item) ? '待复核' : '已处理')}</span></div></header>
        <div class="compare-panes">${casePanel(item.caseA, 'caseA', comparison)}${casePanel(item.caseB, 'caseB', comparison)}</div>
        ${isPending(item) ? `<form class="decision-form" data-candidate="${escapeHtml(item.id)}"><fieldset ${busy.has(item.id) ? 'disabled' : ''}>
          <label>复核结论<select name="decision" required><option value="">请选择</option>
          <option value="distinct" ${draft.decision === 'distinct' ? 'selected' : ''}>独立案例</option>
          <option value="duplicate" ${draft.decision === 'duplicate' ? 'selected' : ''}>确认重复</option></select></label>
          <label>判断依据<input name="note" required maxlength="600" value="${escapeHtml(draft.note || '')}" placeholder="记录证据差异或重复之处"></label>
          <button type="submit" class="button button-primary">保存结论</button></fieldset>
          <p class="decision-status" role="status"></p></form>` : `<p class="decision-result"><b>判断依据</b> ${escapeHtml(item.decisionNote || '未记录')} · ${escapeHtml(item.handledAt?.slice(0, 10) || '')}</p>`}
      </section>`;
    }).join('') || `<div class="surface-empty"><strong>${stage === 'pending' ? '没有待复核的案例' : '暂无已处理记录'}</strong><p>${stage === 'pending' ? '出现疑似重复的案例时，可在此对照原件并记录结论。' : '保存的复核结论将在这里显示。'}</p></div>`;
  }

  async function load(previousStage) {
    if (['resolved', 'pending'].includes(previousStage)) stage = previousStage;
    const token = ++request;
    content.innerHTML = '<p class="workspace-empty" role="status">正在读取复核记录…</p>';
    try {
      const response = await apiFetch('/api/duplicates');
      if (!response.ok) throw new Error();
      const result = await response.json();
      if (token !== request) return;
      candidates = result.candidates;
      render();
    } catch {
      if (token !== request) return;
      $('#duplicate-count').textContent = '复核队列读取失败';
      content.innerHTML = '<div class="surface-empty"><button type="button" class="button button-quiet" data-retry>重新读取</button></div>';
    }
  }

  function bind() {
    $$('[data-decision-tab]').forEach(button => button.onclick = () => { stage = button.dataset.decisionTab; load(); });
    content.addEventListener('error', event => {
      const photo = event.target.closest('.compare-photo');
      if (!photo || event.target.tagName !== 'IMG') return;
      event.target.hidden = true;
      $('.compare-image-error', photo).hidden = false;
    }, true);
    content.onclick = event => {
      const toggle = event.target.closest('[data-compare-images]');
      const pair = event.target.closest('[data-pair]');
      if (toggle) {
        const id = pair.dataset.pair;
        if (comparisons.has(id)) comparisons.delete(id);
        else comparisons.set(id, { caseA: 0, caseB: 0 });
        render();
        $('[data-pair="' + CSS.escape(id) + '"] [data-compare-images]', content).focus({ preventScroll: true });
        return;
      }
      const figure = event.target.closest('.compare-photo');
      const step = event.target.closest('[data-photo-step]');
      if (figure && (step || event.target.closest('[data-photo-retry]'))) {
        const id = pair.dataset.pair;
        const side = figure.dataset.side;
        const position = Number(figure.dataset.position) + Number(step?.dataset.photoStep || 0);
        comparisons.get(id)[side] = position;
        const entry = candidates.find(candidate => candidate.id === id)[side];
        figure.outerHTML = imagePanel(entry, side, position);
        const updated = $('[data-side="' + side + '"]', pair);
        ($('[data-photo-step="' + step?.dataset.photoStep + '"]:enabled', updated) ||
          $('[data-photo-step]:enabled', updated) || $('[data-compare-images]', pair)).focus({ preventScroll: true });
        return;
      }
      if (event.target.closest('[data-retry]')) return load();
      const button = event.target.closest('[data-compare-case]');
      if (button) setView('organize', { caseId: button.dataset.compareCase, origin: 'duplicates', evidence: true });
    };
    content.oninput = event => {
      const form = event.target.closest('form');
      if (form) drafts.set(form.dataset.candidate, Object.fromEntries(new FormData(form)));
    };
    content.onsubmit = async event => {
      event.preventDefault();
      const form = event.target;
      const key = form.dataset.candidate;
      if (busy.has(key)) return;
      const input = Object.fromEntries(new FormData(form));
      if (!input.note.trim()) { form.elements.note.focus(); return; }
      busy.add(key);
      form.querySelector('fieldset').disabled = true;
      try {
        const response = await apiFetch('/api/duplicates/' + encodeURIComponent(key) + '/decision', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input)
        });
        const result = await response.json();
        if (!response.ok && response.status !== 409) throw new Error(result.error || '保存失败，请重试');
        drafts.delete(key);
        toast(response.ok ? '复核结论已保存' : result.error, response.ok ? 'success' : 'info');
        await load();
      } catch (error) {
        const current = content.querySelector('[data-candidate="' + CSS.escape(key) + '"]');
        if (current) current.querySelector('.decision-status').textContent = '结论未保存。' + error.message;
      } finally {
        busy.delete(key);
        const current = content.querySelector('[data-candidate="' + CSS.escape(key) + '"]');
        if (current) current.querySelector('fieldset').disabled = false;
      }
    };
  }

  return { load, bind, stage: () => stage };
}
