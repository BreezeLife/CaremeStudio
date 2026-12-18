import { apiFetch } from './session.js';

export function mountGallery(container, images, initial, onMove, options = {}) {
  const figure = document.createElement('figure');
  figure.className = 'evidence-image';
  figure.innerHTML = `<div class="material-frame">
      <div class="material-status"><p role="status"></p><button type="button" class="text-button" data-image-retry hidden>重新加载</button></div>
    </div>
    <figcaption><button type="button" class="text-button" data-image-step="-1">上一张</button>
    <a class="text-button" target="_blank" rel="noopener" hidden>查看原图</a><button type="button" class="text-button" data-image-delete hidden>删除这张图</button><span></span>
    <button type="button" class="text-button" data-image-step="1">下一张</button></figcaption>`;
  container.append(figure);
  const frame = figure.querySelector('.material-frame');
  const status = frame.querySelector('.material-status');
  const message = status.querySelector('p');
  const retry = status.querySelector('button');
  const link = figure.querySelector('a');
  const remove = figure.querySelector('[data-image-delete]');
  const prev = figure.querySelector('[data-image-step="-1"]');
  const next = figure.querySelector('[data-image-step="1"]');
  let index = Math.max(0, Math.min(initial, images.length - 1));
  let controller, blobUrl, timer;

  function cancel() {
    controller?.abort();
    clearTimeout(timer);
    if (blobUrl) URL.revokeObjectURL(blobUrl);
    blobUrl = null;
    frame.querySelector('img')?.remove();
  }

  async function show() {
    cancel();
    controller = new AbortController();
    const { signal } = controller;
    const item = images[index];
    onMove(index);
    prev.disabled = index === 0;
    next.disabled = index === images.length - 1;
    figure.querySelector('figcaption span').textContent = (index + 1) + ' / ' + images.length;
    link.hidden = true;
    link.removeAttribute('href');
    remove.hidden = !options.onDelete;
    retry.hidden = true;
    status.hidden = false;
    message.textContent = '正在加载图片…';
    frame.setAttribute('aria-busy', 'true');
    timer = setTimeout(() => {
      message.textContent = '仍在读取原图，云端文件首次加载可能较慢。';
      retry.hidden = false;
    }, 3500);
    try {
      const response = await apiFetch(item.url, { signal });
      if (response.status === 404) throw new Error('无图，未找到这张图片的原件。');
      if (!response.ok) throw new Error('图片暂时无法读取，请重试。');
      const blob = await response.blob();
      if (!blob.size) throw new Error('图片尚未完整读出，请重新加载。');
      if (signal.aborted) return;
      blobUrl = URL.createObjectURL(blob);
      const img = new Image();
      img.alt = item.alt || '案例原始图片';
      img.src = blobUrl;
      await img.decode();
      if (signal.aborted) return;
      frame.append(img);
      link.href = item.url;
      link.hidden = false;
      status.hidden = true;
    } catch (error) {
      if (signal.aborted) return;
      message.textContent = error.name === 'EncodingError' ? '图片内容无法解码，请重新加载或补充原图。' :
        error instanceof TypeError ? '连接中断，图片未能加载。' : error.message;
      retry.hidden = false;
    } finally {
      if (!signal.aborted) {
        clearTimeout(timer);
        frame.setAttribute('aria-busy', 'false');
      }
    }
  }

  retry.onclick = show;
  remove.onclick = () => options.onDelete?.(index, images[index]);
  function step(delta) {
    index += delta;
    show();
    const pressed = delta === 1 ? next : prev;
    const other = delta === 1 ? prev : next;
    (pressed.disabled ? other : pressed).focus({ preventScroll: true });
  }
  prev.onclick = () => step(-1);
  next.onclick = () => step(1);
  show();
  return cancel;
}
