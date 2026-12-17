export function createExcerptSources({ $, $$, getField, openSource }) {
  const fields = $$('[data-field-sources]');
  let references = [];

  function render() {
    fields.forEach(group => {
      const name = group.dataset.fieldSources;
      const value = getField(name).value;
      const matches = references.filter(ref => ref.field === name && value.includes(ref.quote));
      group.hidden = !value.trim();
      group.replaceChildren();
      if (!matches.length) {
        group.textContent = '来源未标注';
        return;
      }
      for (const [index, ref] of matches.entries()) {
        const link = document.createElement('a');
        link.href = '#evidence-body';
        link.textContent = (matches.length > 1 ? '摘录 ' + (index + 1) : '摘录来源') + ' · ' + ref.label;
        link.title = ref.quote;
        link.onclick = event => { event.preventDefault(); openSource(ref); };
        group.append(link);
      }
    });
  }

  function load(stored) {
    references = Array.isArray(stored) ? stored.filter(ref =>
      ref && typeof ref.quote === 'string' && ref.quote && typeof ref.source === 'string' &&
      typeof ref.label === 'string' && fields.some(group => group.dataset.fieldSources === ref.field)
    ) : [];
    render();
  }

  function record(field, selection) {
    if (!references.some(ref => ref.field === field && ref.source === selection.source &&
        ref.offset === selection.offset && ref.quote === selection.quote)) {
      references.push({ field, ...selection });
    }
  }

  function current() {
    return references.filter(ref => getField(ref.field).value.includes(ref.quote));
  }

  return { render, load, record, current };
}

export function readSelectedSource(range) {
  const node = range.commonAncestorContainer;
  const element = node.nodeType === 1 ? node : node.parentElement;
  const text = element?.closest('#evidence-body [data-source]');
  if (!text) return null;
  const raw = range.toString();
  const quote = raw.trim();
  if (!quote) return null;
  const before = range.cloneRange();
  before.selectNodeContents(text);
  before.setEnd(range.startContainer, range.startOffset);
  return { source: text.dataset.source, label: text.dataset.label, quote, offset: before.toString().length + raw.indexOf(quote) };
}

export function highlightSource(body, ref) {
  const block = [...body.querySelectorAll('[data-source]')].find(el => el.dataset.source === ref.source);
  if (!block) return false;
  const text = block.textContent;
  let start = ref.offset;
  if (!Number.isInteger(start) || text.slice(start, start + ref.quote.length) !== ref.quote) {
    start = text.indexOf(ref.quote);
    if (start < 0 || start !== text.lastIndexOf(ref.quote)) return false;
  }
  const mark = document.createElement('mark');
  mark.textContent = ref.quote;
  mark.tabIndex = -1;
  block.replaceChildren(text.slice(0, start), mark, text.slice(start + ref.quote.length));
  mark.focus({ preventScroll: true });
  mark.scrollIntoView({ block: 'nearest' });
  return true;
}
