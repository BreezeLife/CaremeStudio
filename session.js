const configuredApiBase = typeof window.CAREME_API_BASE === 'string' ? window.CAREME_API_BASE.trim().replace(/\/$/, '') : '';
const sessionTokenKey = 'careme_session_token';

function readSessionToken() {
  try { return sessionStorage.getItem(sessionTokenKey) || ''; } catch { return ''; }
}

function writeSessionToken(value) {
  try {
    if (value) sessionStorage.setItem(sessionTokenKey, value);
    else sessionStorage.removeItem(sessionTokenKey);
  } catch {}
}

let sessionToken = readSessionToken();

function apiUrl(url) {
  if (/^https?:\/\//i.test(url)) return url;
  return configuredApiBase + url;
}

async function request(url, options = {}) {
  const headers = new Headers(options.headers || {});
  if (sessionToken && !headers.has('Authorization')) headers.set('Authorization', `Bearer ${sessionToken}`);
  return fetch(apiUrl(url), { ...options, headers, credentials: 'include' });
}

export async function apiFetch(url, options) {
  const response = await request(url, options);
  if (response.status === 401) {
    sessionToken = '';
    writeSessionToken('');
    window.dispatchEvent(new Event('session-expired'));
  }
  return response;
}

export function bindSession(startApp) {
  const screen = document.querySelector('#login-screen');
  const shell = document.querySelector('.app-shell');
  const form = document.querySelector('#login-form');
  const message = document.querySelector('#login-message');
  const retry = document.querySelector('#session-retry');
  const submit = form.querySelector('button');
  const logout = document.querySelector('#sign-out');
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('careme-account') : null;
  let current;
  let local = true;

  function lock(text) {
    document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close());
    shell.hidden = true;
    screen.hidden = false;
    form.hidden = !local;
    message.textContent = text;
    document.title = '登录 · 肤小宝案例工作台';
    if (local) form.elements.username.focus();
  }

  function enter(user) {
    if (current && (current.id !== user.id || current.role !== user.role)) {
      lock('正在切换账号…');
      location.reload();
      return;
    }
    const first = !current;
    current = user;
    form.reset();
    screen.hidden = true;
    shell.hidden = false;
    logout.hidden = !local;
    document.querySelector('#home-identity').textContent = user.name + ' · ' + user.id;
    if (first) startApp();
    else document.title = document.querySelector('.nav-item.active span:nth-child(2)').textContent + ' · 肤小宝案例工作台';
  }

  async function check() {
    retry.hidden = true;
    submit.disabled = true;
    try {
      let response;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          response = await request('/api/session', { cache: 'no-store' });
          if (response.ok || ![502, 503, 504].includes(response.status)) break;
        } catch (error) {
          if (attempt === 2) throw error;
        }
        await new Promise(resolve => setTimeout(resolve, 700 * (attempt + 1)));
      }
      if (!response.ok) throw new Error();
      const data = await response.json();
      local = data.local;
      if (data.user) enter(data.user);
      else lock(local ? '' : '请通过团队身份服务登录，再重新连接。');
      retry.hidden = local || Boolean(data.user);
    } catch {
      lock('暂时无法连接工作台，请确认服务已启动。');
      retry.hidden = false;
    } finally { submit.disabled = false; }
  }

  form.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    message.textContent = '正在登录…';
    try {
      const response = await request('/api/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: form.elements.username.value, password: form.elements.password.value })
      });
      const data = await response.json();
      if (!response.ok) {
        message.textContent = data.error || '登录失败，请重试。';
        form.elements.password.focus();
        return;
      }
      sessionToken = typeof data.token === 'string' ? data.token : '';
      writeSessionToken(sessionToken);
      enter(data.user);
      channel?.postMessage('changed');
    } catch { message.textContent = '连接失败，请重试。'; }
    finally { submit.disabled = false; }
  };
  logout.onclick = async () => {
    logout.disabled = true;
    try {
      const response = await request('/api/logout', { method: 'POST' });
      if (!response.ok) throw new Error();
      sessionToken = '';
      writeSessionToken('');
      lock('');
      channel?.postMessage('changed');
      history.replaceState(null, '', '#/home');
      location.reload();
    } catch { document.querySelector('#home-identity').textContent = '退出失败，请重试。'; }
    finally { logout.disabled = false; }
  };
  retry.onclick = check;
  window.addEventListener('session-expired', () => { if (!shell.hidden) lock('登录已过期，请重新登录。'); });
  if (channel) channel.onmessage = check;
  window.addEventListener('pageshow', event => { if (event.persisted) check(); });
  check();
}
