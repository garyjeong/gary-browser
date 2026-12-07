// gary-browser 확장: 내 맥의 중계기에 붙어, 받은 도구 호출을 디버거(CDP)로 이 브라우저에서 실행한다.
let lastTab = null;
const attached = new Set();
const ownTabs = new Set(); // open 이 새로 만든 탭. 번호 없이 close 하면 이 탭만 닫는다
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const kind = () => (navigator.userAgentData?.brands || []).some((b) => /brave/i.test(b.brand)) ? '브레이브' : '크롬';
async function myName() {
  const { name } = await chrome.storage.local.get('name');
  return (name || '').trim() || kind();
}
const setStatus = (status) => chrome.storage.session.set({ status });

// 팝업 「최근 활동」: 도구 이름과 주소·ref 만. 입력한 글자·실행한 식은 적지 않는다.
async function note(tool, args, ok) {
  const { recent = [] } = await chrome.storage.session.get('recent');
  const what = args.url || args.ref || (args.tabId ? `탭 ${args.tabId}` : '');
  recent.unshift({ t: Date.now(), line: `${ok ? '' : '실패 · '}${tool}${what ? ' · ' + what : ''}` });
  await chrome.storage.session.set({ recent: recent.slice(0, 8) });
}

// ── 중계기 연결 ─────────────────────────────────────────
// 크롬 네이티브 메시지: 크롬이 등록된 다리(com.gary.browser)를 이 확장에만 띄워 주고,
// 다리는 내 계정 폴더 안 통로로 중계기에 붙는다. 네트워크 포트도 열쇠도 없다.
// 다리가 붙어 있는 동안 서비스 워커는 잠들지 않는다(크롬 105+). 붙어 있다 끊기면 3초 뒤 다시, 처음부터 안 붙으면 30초 알람이 다시 붙인다
// (중계기가 꺼져 있을 때 몇 초마다 node 를 띄우지 않으려는 것).
const HOST = 'com.gary.browser';
let port = null;

async function hello() {
  const p = port;
  p?.postMessage({ type: 'hello', name: await myName(), browser: kind(), version: chrome.runtime.getManifest().version });
}

async function connect() {
  const { paused } = await chrome.storage.local.get('paused');
  if (paused || port) return;
  const p = (port = chrome.runtime.connectNative(HOST));
  let welcomed = false, rejected = false;
  p.onMessage.addListener(async (m) => {
    if (m.type === 'welcome') { welcomed = true; return setStatus({ state: 'connected', name: m.name }); }
    if (m.type === 'error') {
      // 이름이 겹쳐 거절당함 → 연결을 닫아 두고 30초 알람이 다시 붙인다(상대가 끊기면 저절로 붙음). 팝업에는 오류를 남긴다.
      rejected = true;
      if (port === p) port = null;
      p.disconnect();
      return setStatus({ state: 'error', message: m.message });
    }
    if (m.type === 'reload') return chrome.runtime.reload();
    const args = m.args || {};
    try {
      const result = await TOOLS[m.tool](args);
      p.postMessage({ id: m.id, ok: true, result });
      note(m.tool, args, true);
    } catch (err) {
      p.postMessage({ id: m.id, ok: false, error: String(err?.message || err) });
      note(m.tool, args, false);
    }
  });
  p.onDisconnect.addListener(() => {
    const why = chrome.runtime.lastError?.message || '';
    if (rejected) return;
    if (port === p) port = null;
    setStatus({ state: 'closed', message: /not found/i.test(why) ? '다리 프로그램이 등록되지 않았습니다 · 설치 스크립트를 돌리세요' : '' });
    if (welcomed) setTimeout(connect, 3000);
  });
  hello();
}

chrome.alarms.create('reconnect', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(connect);
chrome.runtime.onStartup.addListener(connect);
chrome.runtime.onInstalled.addListener(connect);
chrome.storage.onChanged.addListener((ch, area) => {
  if (area !== 'local') return;
  if (ch.paused?.newValue) { port?.disconnect(); port = null; return setStatus({ state: 'paused' }); }
  if (ch.name) hello();
  connect();
});
connect();

// ── 디버거 · 탭 ────────────────────────────────────────
chrome.debugger.onDetach.addListener(({ tabId }) => attached.delete(tabId));
chrome.tabs.onRemoved.addListener((id) => { attached.delete(id); ownTabs.delete(id); if (lastTab === id) lastTab = null; });

async function cdp(tabId, method, params) {
  if (!attached.has(tabId)) {
    await chrome.debugger.attach({ tabId }, '1.3');
    attached.add(tabId);
  }
  return chrome.debugger.sendCommand({ tabId }, method, params);
}

async function js(tabId, expression) {
  const r = await cdp(tabId, 'Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}

async function tabOf(args) {
  const id = args.tabId ?? lastTab;
  if (id == null) throw new Error('탭 번호가 없습니다. open 으로 탭을 먼저 열거나 tabs 로 번호를 확인하세요');
  await chrome.tabs.get(id);
  return id;
}

function waitLoad(tabId, ms = 20_000) {
  return new Promise((resolve) => {
    const done = () => { chrome.tabs.onUpdated.removeListener(fn); clearTimeout(timer); resolve(); };
    const fn = (id, info) => id === tabId && info.status === 'complete' && done();
    const timer = setTimeout(done, ms);
    chrome.tabs.onUpdated.addListener(fn);
    chrome.tabs.get(tabId).then((t) => t.status === 'complete' && done(), done);
  });
}

async function intoAiGroup(tabId) {
  const tab = await chrome.tabs.get(tabId);
  const [group] = await chrome.tabGroups.query({ windowId: tab.windowId, title: 'AI' });
  const groupId = await chrome.tabs.group(group ? { tabIds: tabId, groupId: group.id } : { tabIds: tabId, createProperties: { windowId: tab.windowId } });
  if (!group) await chrome.tabGroups.update(groupId, { title: 'AI', color: 'purple' });
}

// 화면에 보이는 누를 수 있는 요소에 data-gb-ref 를 붙이고 목록을 돌려준다.
// ponytail: iframe 안 요소는 못 본다. 필요해지면 DOM.getFlattenedDocument 나 프레임별 실행으로 넓힌다.
const SNAPSHOT = `(() => {
  document.querySelectorAll('[data-gb-ref]').forEach((e) => e.removeAttribute('data-gb-ref'));
  const sel = 'a[href],button,input,textarea,select,summary,[role=button],[role=link],[role=checkbox],[role=radio],[role=tab],[role=menuitem],[role=option],[role=switch],[contenteditable=""],[contenteditable=true],[onclick]';
  const out = []; let i = 0;
  for (const el of document.querySelectorAll(sel)) {
    const r = el.getBoundingClientRect(); const st = getComputedStyle(el);
    if (!r.width || !r.height || st.visibility === 'hidden' || st.display === 'none') continue;
    const ref = 'e' + (++i); el.setAttribute('data-gb-ref', ref);
    const secret = el.type === 'password';
    const name = (el.getAttribute('aria-label') || el.innerText || (secret ? '' : el.value) || el.placeholder || el.title || el.alt || '').trim().replace(/\\s+/g, ' ').slice(0, 80);
    const role = el.getAttribute('role') || el.tagName.toLowerCase() + (el.type && el.tagName !== 'BUTTON' ? ':' + el.type : '');
    const where = r.top < 0 || r.top > innerHeight ? ' (화면 밖)' : '';
    out.push(ref + ' ' + role + ' "' + name + '"' + where);
    if (i >= 500) { out.push('… 500개에서 멈춤'); break; }
  }
  return location.href + '\\n' + document.title + '\\n\\n' + out.join('\\n');
})()`;

async function center(tabId, ref) {
  const safe = String(ref).replace(/[^\w-]/g, '');
  const p = await js(tabId, `(() => { const e = document.querySelector('[data-gb-ref="${safe}"]'); if (!e) return null;
    e.scrollIntoView({ block: 'center', inline: 'center' }); const r = e.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  if (!p) throw new Error(`${ref} 를 찾지 못했습니다. 페이지가 바뀌었으면 snapshot 을 다시 하세요`);
  return p;
}

// 한 번도 그려지지 않은 뒤 탭은 키 · 마우스 입력을 조용히 버린다. 화면을 한 번 찍으면 받기 시작한다(2026-12-07 실측).
// 입력 직전마다 1픽셀만 찍어 깨운다.
const wake = (tabId) => cdp(tabId, 'Page.captureScreenshot', { format: 'jpeg', quality: 1, clip: { x: 0, y: 0, width: 1, height: 1, scale: 1 } });

async function mouseClick(tabId, { x, y }) {
  await wake(tabId);
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased'])
    await cdp(tabId, 'Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 });
}

const KEYS = { Enter: [13, '\r'], Tab: [9], Escape: [27], Backspace: [8], Delete: [46], Space: [32, ' '], ArrowUp: [38], ArrowDown: [40], ArrowLeft: [37], ArrowRight: [39], PageUp: [33], PageDown: [34], Home: [36], End: [35] };
async function press(tabId, key) {
  const [code, text] = KEYS[key] || [];
  if (!code) throw new Error(`모르는 키입니다: ${key}. 쓸 수 있는 키: ${Object.keys(KEYS).join(' ')}`);
  const base = { key: key === 'Space' ? ' ' : key, code: key, windowsVirtualKeyCode: code };
  await wake(tabId);
  await cdp(tabId, 'Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...base, text });
  await cdp(tabId, 'Input.dispatchKeyEvent', { type: 'keyUp', ...base });
}

// 웹 주소만 연다. file · chrome · javascript 같은 주소는 거부하고, 스킴이 없으면 https:// 를 붙인다.
function webUrl(raw) {
  const url = String(raw || '').trim();
  const full = /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(url) ? url : `https://${url}`; // localhost:3000 의 「:3000」은 포트
  if (!/^https?:\/\//i.test(full)) throw new Error(`웹 주소(http · https)만 열 수 있습니다: ${url.slice(0, 80)}`);
  return full;
}

// ── 도구: 이름은 중계기의 MCP 도구 이름과 같다 ─────────────
const TOOLS = {
  async tabs() {
    const all = await chrome.tabs.query({});
    return { text: all.map((t) => `${t.id}${t.active ? ' *' : ''} ${t.title} — ${t.url}`).join('\n') };
  },
  async open({ url, tabId }) {
    url = webUrl(url);
    let t = tabId ? await chrome.tabs.update(tabId, { url }) : await chrome.tabs.create({ url, active: false });
    if (!tabId) { ownTabs.add(t.id); await intoAiGroup(t.id); }
    lastTab = t.id;
    await sleep(300);
    await waitLoad(t.id);
    t = await chrome.tabs.get(t.id);
    return { text: `tabId ${t.id}\n${t.title}\n${t.url}` };
  },
  async read(a) {
    const v = await js(await tabOf(a), `({ url: location.href, title: document.title, text: document.body ? document.body.innerText : '' })`);
    const more = v.text.length > 30_000 ? `\n\n… ${v.text.length}자 중 30000자만` : '';
    return { text: `${v.url}\n${v.title}\n\n${v.text.slice(0, 30_000)}${more}` };
  },
  async snapshot(a) {
    return { text: await js(await tabOf(a), SNAPSHOT) };
  },
  async click(a) {
    const id = await tabOf(a);
    const p = a.ref ? await center(id, a.ref) : { x: a.x, y: a.y };
    if (p.x == null || p.y == null) throw new Error('ref 나 x · y 가 필요합니다');
    await mouseClick(id, p);
    await sleep(400);
    return { text: `눌렀습니다 (${Math.round(p.x)}, ${Math.round(p.y)})` };
  },
  // 뒤 탭에서는 디버거의 Input.insertText 가 조용히 버려진다(2026-12-07 실측).
  // 페이지 안 execCommand 는 사람이 친 것처럼 input 이벤트를 내고 뒤 탭에서도 된다. 안 되는 칸은 값 설정으로 대신한다.
  async type(a) {
    const id = await tabOf(a);
    if (a.ref) {
      await mouseClick(id, await center(id, a.ref));
      await js(id, `document.querySelector('[data-gb-ref="${String(a.ref).replace(/[^\w-]/g, '')}"]')?.focus()`);
    }
    const how = await js(id, `(() => {
      const e = document.activeElement, text = ${JSON.stringify(a.text)};
      if (!e || e === document.body) return 'nofocus';
      if (document.execCommand('insertText', false, text)) return 'typed';
      if (!('value' in e)) return 'fail';
      const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), 'value')?.set;
      set ? set.call(e, e.value + text) : (e.value += text);
      e.dispatchEvent(new Event('input', { bubbles: true }));
      e.dispatchEvent(new Event('change', { bubbles: true }));
      return 'set';
    })()`);
    if (how === 'nofocus') throw new Error('입력할 칸이 선택돼 있지 않습니다. ref 로 칸을 지정하세요');
    if (how === 'fail') throw new Error('이 요소에는 글자를 넣지 못했습니다');
    if (a.submit) await press(id, 'Enter');
    return { text: `${a.text.length}자 입력했습니다${how === 'set' ? '(값 설정)' : ''}${a.submit ? ' · Enter' : ''}` };
  },
  async key(a) {
    await press(await tabOf(a), a.key);
    return { text: `${a.key} 눌렀습니다` };
  },
  // 뒤 탭은 화면을 그리지 않아 휠 입력이 응답 없이 멈춘다(2026-12-07 실측). 스크롤 위치를 직접 옮긴다.
  // ponytail: 페이지 전체만 움직인다. 안쪽 스크롤 칸이 필요하면 ref 를 받아 그 요소의 scrollTop 을 옮긴다.
  async scroll(a) {
    const y = await js(await tabOf(a), `(() => { const s = document.scrollingElement || document.body; s.scrollTop += ${Number(a.dy ?? 600)}; return Math.round(s.scrollTop) + ' / ' + (s.scrollHeight - innerHeight); })()`);
    return { text: `스크롤 위치 ${y}` };
  },
  async screenshot(a) {
    const r = await cdp(await tabOf(a), 'Page.captureScreenshot', { format: 'jpeg', quality: 70 });
    return { image: r.data, mime: 'image/jpeg' };
  },
  async eval(a) {
    const v = await js(await tabOf(a), a.expression);
    return { text: typeof v === 'string' ? v : JSON.stringify(v, null, 1) ?? 'undefined' };
  },
  async close(a) {
    const id = await tabOf(a);
    if (a.tabId == null && !ownTabs.has(id)) throw new Error('이 탭은 에이전트가 연 탭이 아닙니다. 닫으려면 tabId 를 적으세요');
    await chrome.tabs.remove(id);
    return { text: '닫았습니다' };
  },
};
