const views = new Set(['home', 'library', 'upload', 'inbox', 'organize', 'duplicates', 'review']);

function readRoute() {
  const match = /^#\/([^/]+)(?:\/([^/]+))?$/.exec(location.hash);
  if (!match || !views.has(match[1]) || (match[2] && match[1] !== 'organize')) return { view: 'home' };
  try {
    return { view: match[1], caseId: match[2] ? decodeURIComponent(match[2]) : '' };
  } catch {
    return { view: 'home' };
  }
}

function address({ view, options }) {
  const id = view === 'organize' && options.caseId;
  return '#/' + view + (id ? '/' + encodeURIComponent(id) : '');
}

export function createNavigation({ open, canLeave, readPage }) {
  let current;
  let timer;
  let pendingAction = null;
  const snapshots = new Map();

  function entry(view, options = {}, index = 0) {
    return { studio: true, key: crypto.randomUUID?.() || Math.random().toString(36), index, view, options };
  }

  function remember(write = true) {
    clearTimeout(timer);
    if (!current) return;
    current.page = readPage(current.view);
    snapshots.set(current.key, current.page);
    if (write && history.state?.key === current.key) history.replaceState(current, '');
  }

  function updateSoon() {
    clearTimeout(timer);
    timer = setTimeout(remember, 180);
  }

  function show(next) {
    current = next;
    open(next.view, next.options, snapshots.get(next.key) || next.page);
  }

  function navigate(view, options = {}) {
    if (!views.has(view)) return;
    if (view === current.view && view === 'organize' && (!options.caseId || options.caseId === current.options.caseId)) return;
    const action = () => {
      remember();
      if (view === current.view && view !== 'organize') {
        show(current);
        return;
      }
      const next = entry(view, options, current.index + 1);
      next.parent = current.view;
      history.pushState(next, '', address(next));
      show(next);
    };
    if (!canLeave()) { pendingAction = action; return; }
    pendingAction = null;
    action();
  }

  function start() {
    const route = readRoute();
    const saved = history.state;
    const initial = saved?.studio && address(saved) === location.hash
      ? saved : entry(route.view, route.caseId ? { caseId: route.caseId } : {});
    history.scrollRestoration = 'manual';
    history.replaceState(initial, '', address(initial));
    window.addEventListener('popstate', event => {
      const target = event.state?.studio ? event.state : null;
      if (target?.key === current.key) return;
      if (!canLeave()) {
        if (target && target.index !== current.index) {
          pendingAction = () => history.go(target.index - current.index);
          history.go(current.index - target.index);
        }
        else history.replaceState(current, '', address(current));
        return;
      }
      remember(false);
      if (target && address(target) === location.hash) return show(target);
      const route = readRoute();
      const next = entry(route.view, route.caseId ? { caseId: route.caseId } : {}, current.index + 1);
      history.replaceState(next, '', address(next));
      show(next);
    });
    window.addEventListener('beforeunload', () => remember());
    window.addEventListener('pagehide', () => remember());
    show(initial);
  }

  function selectedCase(caseId) {
    if (current?.view !== 'organize' || current.options.caseId === caseId) return;
    current.options = { ...current.options, caseId };
    history.replaceState(current, '', address(current));
  }

  function returnTo(view) {
    if (current.parent === view && current.index > 0) history.back();
    else navigate(view);
  }

  function proceedPending() {
    const action = pendingAction;
    pendingAction = null;
    action?.();
  }

  function defer(action) { pendingAction = action; }

  return { start, navigate, selectedCase, returnTo, remember, updateSoon, proceedPending, defer };
}
