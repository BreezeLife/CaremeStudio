import { apiFetch } from './session.js';

function parseXml(value) {
  const xml = new DOMParser().parseFromString(value, 'application/xml');
  if (xml.getElementsByTagName('parsererror').length) throw new Error('Word 正文解析失败，可下载原件查看。');
  return xml;
}

export async function loadWordPreview(caseId, signal) {
  const base = '/api/cases/' + encodeURIComponent(caseId);
  const response = await apiFetch(base + '/word-preview', { signal, cache: 'no-store' });
  if (!response.ok) {
    if (response.status === 404) throw new Error('未找到 Word 原件。');
    const error = await response.json().catch(() => ({}));
    throw new Error(error.error || 'Word 原件暂时无法读取。');
  }
  const data = await response.json();
  if (typeof data.document !== 'string') throw new Error('请重启案例工作台以启用 Word 图文预览。');
  const doc = parseXml(data.document);
  const ns = doc.documentElement.namespaceURI;
  const paragraphs = Array.from(doc.getElementsByTagNameNS(ns, 'p'), paragraph =>
    Array.from(paragraph.getElementsByTagNameNS(ns, '*'), node => {
      if (node.localName === 't') return node.textContent;
      if (node.localName === 'tab') return '\t';
      if (node.localName === 'br' || node.localName === 'cr') return '\n';
      return '';
    }).join('')
  );
  const relationships = new Map();
  if (data.relationships) {
    for (const rel of parseXml(data.relationships).getElementsByTagNameNS('*', 'Relationship')) {
      if (rel.getAttribute('Type')?.endsWith('/image') && rel.getAttribute('TargetMode') !== 'External') {
        relationships.set(rel.getAttribute('Id'), rel.getAttribute('Target'));
      }
    }
  }
  const images = [];
  let unsupported = 0;
  const seen = new Set();
  for (const node of doc.getElementsByTagName('*')) {
    if (node.localName !== 'blip' && node.localName !== 'imagedata') continue;
    const attribute = node.localName === 'blip' ? 'embed' : 'id';
    const id = Array.from(node.attributes).find(a => a.localName === attribute && a.namespaceURI?.endsWith('/relationships'))?.value;
    const target = relationships.get(id);
    if (!target || seen.has(target)) continue;
    seen.add(target);
    let name;
    try { name = decodeURIComponent(target).match(/^(?:\/word\/|\.\/)?media\/([^/\\]+)$/)?.[1]; } catch { /* Filename is not URI encoded. */ }
    if (!name || !/\.(?:png|jpe?g|webp|gif|bmp|avif)$/i.test(name)) {
      unsupported++;
      continue;
    }
    images.push({ url: base + '/word-media/' + encodeURIComponent(name), alt: 'Word 内嵌图片 ' + (images.length + 1) });
  }
  return { text: paragraphs.filter(p => p.trim()).join('\n\n'), images, unsupported };
}
