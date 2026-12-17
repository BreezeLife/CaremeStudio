const stages = {
  open: ['全部待处理'], input: ['待补录', '录入 / 整理员', '去补录'],
  review: ['待审核', '审核员', '核对授权'], restricted: ['交付受限', '审核员', '核对限制'],
  duplicate: ['待复核', '整理员', '对照材料'], ready: ['可交付', '审核员', '查看导出'],
  resolved: ['已复核', '整理员', '查看结论'], revoked: ['已撤回', '审核员', '查看记录']
};
const openStages = ['input', 'review', 'restricted', 'duplicate'];
const dateFormat = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
const when = value => value && Number.isFinite(Date.parse(value)) ? dateFormat.format(new Date(value)) : '未记录';

export function createTaskBoard({ $, escapeHtml, setView }) {
  let data, rows = [], page = 0, stage = 'open';
  const limit = 6;
  const selector = $('#task-stage');
  function render() {
    const filtered = rows.filter(row => stage === 'open' ? openStages.includes(row.stage) : row.stage === stage);
    page = Math.max(0, Math.min(page, Math.ceil(filtered.length / limit) - 1));
    const offset = page * limit;
    $('#task-list').innerHTML = filtered.slice(offset, offset + limit).map((row, index) => {
      const [label, owner, action] = stages[row.stage];
      const coreMissing = row.missing || [];
      const auditMissing = row.auditMissing || [];
      const missing = [...new Set([...coreMissing, ...auditMissing])];
      const note = row.stage === 'input'
        ? (missing.length > 3 ? '缺少' + missing.slice(0, 3).join('、') + '等 ' + missing.length + ' 项' : '缺少' + missing.join('、'))
        : label;
      const time = row.reviewedAt && row.stage === 'ready' ? '审核于 ' + when(row.reviewedAt) : '更新于 ' + when(row.updatedAt);
      const canAct = data.canReview || ['duplicate', 'resolved', 'input'].includes(row.stage);
      return `<article class="task-row"><div><strong>${escapeHtml(row.title || '未命名案例')}</strong><small>${escapeHtml(note)} · ${owner}</small></div><time>${time}</time><button type="button" class="text-button" data-task="${index}">${canAct ? action : '查看案例'}</button></article>`;
    }).join('') || '<p class="workspace-empty">这一队列目前没有任务。</p>';
    $('#task-range').textContent = filtered.length ? `第 ${offset+1}–${Math.min(offset+limit, filtered.length)} 项，共 ${filtered.length} 项` : '共 0 项';
    $('#task-prev').disabled = !page;
    $('#task-next').disabled = offset + limit >= filtered.length;
    $('#task-list').onclick = event => {
      const button = event.target.closest('[data-task]');
      if (!button) return;
      const row = filtered[offset + Number(button.dataset.task)];
      if (row.stage === 'duplicate' || row.stage === 'resolved') {
        setView('duplicates', { stage: row.stage === 'resolved' ? 'resolved' : 'pending', pairId: row.id });
      } else if (row.stage === 'ready' && data.canReview) {
        setView('review', { stage: 'exportable', channel: data.channel, query: row.id });
      } else {
        setView('organize', { caseId: row.id, origin: 'home', reviewCaseIds: data.tasks.filter(task => task.stage === row.stage).map(task => task.id) });
      }
    };
  }
  selector.onchange = () => { stage = selector.value; page = 0; render(); };
  $('#task-prev').onclick = () => { page--; render(); };
  $('#task-next').onclick = () => { page++; render(); };
  return {
    snapshot: () => ({ taskStage: stage, taskPage: page, channel: $('#task-channel').value }),
    update(result, saved) {
      data = result;
      rows = [...data.tasks, ...data.pairs].sort((a,b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0));
      const counts = Object.fromEntries(Object.keys(stages).map(key => [key, 0]));
      for (const row of rows) counts[row.stage]++;
      counts.open = openStages.reduce((sum,key) => sum + counts[key], 0);
      stage = saved?.taskStage && Object.hasOwn(stages, saved.taskStage) ? saved.taskStage : stage;
      page = saved?.taskPage ?? page;
      selector.replaceChildren(...Object.entries(stages).map(([key,[label]]) => new Option(label + '（' + counts[key] + '）',key)));
      selector.value = stage;
      const total = data.tasks.length - counts.revoked;
      const filled = data.tasks.filter(row => row.stage !== 'revoked' && !row.missing.length).length;
      for (const [id, completed, size, unit] of [['input', filled, total, '条'], ['pair', counts.resolved, data.pairs.length, '组']]) {
        $('#' + id + '-count').textContent = completed + ' / ' + size + ' ' + unit;
        $('#' + id + '-progress').max = size || 1;
        $('#' + id + '-progress').value = completed;
      }
      $('#task-progress').max = total || 1;
      $('#task-progress').value = counts.ready;
      $('#task-progress-copy').textContent = `${total ? Math.round(100*counts.ready/total) : 0}% · ${counts.ready} / ${total} 条可交付`;
      $('#task-refreshed').textContent = '统计于 ' + when(data.asOf) + (counts.revoked ? ' · 已撤回 ' + counts.revoked + ' 条' : '');
      const integration = data.integration;
      const integrationPending = integration ? (integration.matchStatus?.unmatched || 0) + (integration.matchStatus?.manual || 0) : 0;
      const linkPending = integration?.requiresManualCaseLink || 0;
      const manualReviewRecords = integration?.manualReviewRecords || 0;
      const pendingCopy = [integrationPending && `${integrationPending} 条来源待人工归属`, manualReviewRecords && `${manualReviewRecords} 条来源需人工核对`, linkPending && `${linkPending} 条既有案例待写入来源编号`].filter(Boolean).join('，');
      $('#task-summary').textContent = `尚有 ${counts.input} 条待补录、${counts.review} 条待审核、${counts.restricted} 条交付受限，另有 ${counts.duplicate} 组待复核${pendingCopy ? `，${pendingCopy}` : ''}。`;
      const auditSummary = $('#source-audit-summary');
      if (auditSummary) {
        if (!integration) {
          auditSummary.textContent = '尚未导入 Excel 集成记录。';
        } else {
          const linked = integration.workbookHashesLinkedToCurrentCases ?? 0;
          const images = integration.workbookUniqueImageHashes ?? 0;
          const manual = (integration.matchStatus?.unmatched || 0) + (integration.matchStatus?.manual || 0);
          auditSummary.textContent = `${integration.workbookCases || 0} 条 Excel 案例 · ${linked} / ${images} 个图片哈希已关联 · ${manual + (integration.manualReviewRecords || 0) + (integration.requiresManualCaseLink || 0)} 条来源关联待核对`;
          const metrics = $('#source-audit-metrics');
          if (metrics) {
            metrics.innerHTML = [
              ['Excel 案例', integration.workbookCases || 0],
              ['原图文件', integration.archiveImageFiles || 0],
              ['Word 原件', integration.sourceDocumentsInWorkbook || 0],
              ['待核对关联', linkPending || integration.workbookHashesNotLinkedToCurrentCases || 0]
            ].map(([label, value]) => `<div><span>${escapeHtml(String(label))}</span><strong>${escapeHtml(String(value))}</strong></div>`).join('');
          }
        }
      }
      render();
    }
  };
}
