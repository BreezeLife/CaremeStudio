// The server derives reviewer identity and validates every authorization change.
const channelNames = { app: '肤小宝 App', wechat: '微信' };

export function formatScopes(scopes) {
  return Array.isArray(scopes) ? scopes.map(key => channelNames[key] || key).join('、') : '';
}

export function bindReviewForm({ $, submit }) {
  const dialog = $('#review-dialog');
  const form = $('#review-form');
  const message = $('#review-form-status');
  let entry;
  let busy = false;

  function open(record) {
    entry = record;
    form.reset();
    message.textContent = '';
    $('#review-target').textContent = record.title || record.id;
    $('#review-images').hidden = !record.sourceImages?.length;
    $('#review-images').disabled = !record.sourceImages?.length;
    const review = record.review || {};
    const previous = $('#previous-review');
    previous.hidden = review.status !== 'approved';
    if (!previous.hidden) {
      previous.textContent = '上次文字授权为' + (formatScopes(review.scopes) || '无') + '，图片授权为' + (formatScopes(review.imageScopes) || '无') + '。请勾选本次完整授权范围。';
    }
    const expiry = new Date(review.authorizationExpiresAt);
    if (Number.isFinite(+expiry)) {
      const local = new Date(expiry.getTime() - expiry.getTimezoneOffset() * 60000);
      form.elements.expiry.value = local.toISOString().slice(0, -1);
    }
    $('#revoke-review').hidden = review.status !== 'approved';
    dialog.showModal();
  }

  async function save(review) {
    if (busy) return;
    busy = true;
    form.inert = true;
    message.textContent = '正在保存…';
    try {
      await submit(entry, review);
      dialog.close();
    } catch (error) {
      message.textContent = error.message || '保存失败，请重试。';
    } finally {
      busy = false;
      form.inert = false;
    }
  }

  dialog.oncancel = event => { if (busy) event.preventDefault(); };
  $('#close-review').onclick = () => dialog.close();
  $('#revoke-review').onclick = () => {
    if (window.confirm('撤回后，此案例将停止导出。确认撤回授权？')) save({ status: 'revoked' });
  };
  form.onsubmit = event => {
    event.preventDefault();
    const values = new FormData(form);
    const scopes = values.getAll('scopes');
    const imageScopes = values.getAll('imageScopes');
    if (!scopes.length) {
      message.textContent = '请选择至少一个文字授权渠道。';
      form.querySelector('[name="scopes"]').focus();
      return;
    }
    if (imageScopes.length && !values.has('sourceImagesVerified')) {
      message.textContent = '为图片授权前，请先核验原图与展示图。';
      form.elements.sourceImagesVerified.focus();
      return;
    }
    const expiry = values.get('expiry');
    if (expiry && !(new Date(expiry).getTime() > Date.now())) {
      message.textContent = '请选择未来的授权到期时间。';
      form.elements.expiry.focus();
      return;
    }
    save({
      status: 'approved', displayAuthorized: values.has('displayAuthorized'), anonymized: values.has('anonymized'),
      scopes, imageScopes, sourceImagesVerified: values.has('sourceImagesVerified'),
      ...(expiry && { authorizationExpiresAt: new Date(expiry).toISOString() })
    });
  };
  return open;
}
