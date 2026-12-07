// gary-browser 확장: 내 맥의 중계기에 붙어, 받은 도구 호출을 디버거(CDP)로 이 브라우저에서 실행한다.
// 탭 번호는 중계기가 채워 보낸다(에이전트 연결마다 자기 마지막 탭을 기억한다). 여기서는 늘 tabId 를 받는다.
const attached = new Set();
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
let quick = 0; // 붙어 있다 끊기면 3초 간격으로 몇 번 더 붙어 본다(중계기가 다시 켜지는 중이면 첫 시도는 실패한다)

async function hello() {
  const p = port;
  p?.postMessage({ type: 'hello', name: await myName(), browser: kind(), version: chrome.runtime.getManifest().version });
}

async function connect() {
  const { paused } = await chrome.storage.local.get('paused');
  if (paused || port) return;
  const p = (port = chrome.runtime.connectNative(HOST));
  let rejected = false;
  setStatus({ state: 'connecting' });
  p.onMessage.addListener(async (m) => {
    if (m.type === 'welcome') { quick = 5; return setStatus({ state: 'connected', name: m.name }); }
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
      // 같은 탭의 호출은 차례로 돌린다(스냅샷과 누르기 · 두 입력이 섞이지 않게). 새 탭 열기 · 탭 목록은 탭이 없다.
      const result = await (args.tabId == null ? TOOLS[m.tool](args) : inTurn(args.tabId, m.tool, args.dialog, () => TOOLS[m.tool](args)));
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
    if (quick > 0) { quick--; setTimeout(connect, 3000); }
  });
  hello();
}

chrome.alarms.create('reconnect', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(connect);
chrome.runtime.onStartup.addListener(connect);
chrome.runtime.onInstalled.addListener(connect);
chrome.storage.onChanged.addListener((ch, area) => {
  if (area !== 'local' || !(ch.paused || ch.name)) return; // 스냅샷 번호(gen) 같은 다른 값은 연결과 무관
  if (ch.paused?.newValue) { port?.disconnect(); port = null; return setStatus({ state: 'paused' }); }
  if (ch.name) hello();
  connect();
});
connect();

// ── 디버거 · 탭 ────────────────────────────────────────
const worlds = new Map(); // 탭 → 격리 실행 맥락 id(페이지 JS 가 못 보는 곳. ref 가 가리키는 요소를 여기 둔다)
const dialogs = new Map(); // 탭 → 떠 있는 경고 · 확인 창
const busy = new Map(); // 탭 → 에이전트 호출이 도는 중일 때 대화상자에 할 일(accept · dismiss)
const handled = new Map(); // 탭 → 이번 호출 중에 뜬 대화상자를 어떻게 했는지
const forget = (id) => { attached.delete(id); worlds.delete(id); dialogs.delete(id); };
chrome.debugger.onDetach.addListener(({ tabId }) => forget(tabId));
chrome.tabs.onRemoved.addListener(forget);

// 에이전트 호출 중에 뜬 대화상자만 처리한다(기본은 취소). 사용자가 그 탭에서 띄운 것은 사용자 몫이라 건드리지 않는다.
chrome.debugger.onEvent.addListener(({ tabId }, method, p) => {
  if (method === 'Page.javascriptDialogClosed') return dialogs.delete(tabId);
  if (method !== 'Page.javascriptDialogOpening') return;
  dialogs.set(tabId, p);
  if (!busy.has(tabId)) return;
  const accept = busy.get(tabId) === 'accept';
  chrome.debugger.sendCommand({ tabId }, 'Page.handleJavaScriptDialog', { accept }).catch(() => {});
  handled.set(tabId, `${p.type} 창 「${String(p.message).slice(0, 200)}」 이 떠서 ${accept ? '수락' : '취소'}했습니다`);
});

const turns = new Map(); // 탭 → 그 탭의 마지막 작업
function inTurn(tabId, tool, dialog, fn) {
  const run = (turns.get(tabId) || Promise.resolve()).catch(() => {}).then(async () => {
    const d = dialogs.get(tabId);
    if (d && tool !== 'close') throw new Error(`이 탭에 ${d.type} 창 「${String(d.message).slice(0, 200)}」 이 떠 있습니다. 사용자가 닫은 뒤 다시 부르세요`);
    busy.set(tabId, dialog === 'accept' ? 'accept' : 'dismiss');
    try {
      const r = await fn();
      const note = handled.get(tabId);
      return note && r?.text ? { ...r, text: `${r.text}\n(${note})` } : r;
    } finally { busy.delete(tabId); handled.delete(tabId); }
  });
  turns.set(tabId, run);
  run.catch(() => {}).finally(() => turns.get(tabId) === run && turns.delete(tabId));
  return run;
}

async function cdp(tabId, method, params) {
  if (!attached.has(tabId)) {
    // 서비스 워커가 다시 뜨면 기억은 비어도 디버거는 붙어 있다 → 그 오류는 붙은 것으로 본다.
    await chrome.debugger.attach({ tabId }, '1.3').catch((e) => { if (!/already attached/i.test(e.message)) throw e; });
    attached.add(tabId);
    await chrome.debugger.sendCommand({ tabId }, 'Page.enable'); // 대화상자 알림을 받으려고
  }
  return chrome.debugger.sendCommand({ tabId }, method, params);
}

async function js(tabId, expression) {
  const r = await cdp(tabId, 'Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}

// 페이지 JS 가 볼 수도 바꿀 수도 없는 격리 맥락에서 돌린다. 페이지가 새로 열리면 맥락이 없어지므로 새로 만든다.
async function iso(tabId, expression) {
  for (let fresh = !worlds.has(tabId); ; fresh = true) {
    if (fresh) {
      const { frameTree } = await cdp(tabId, 'Page.getFrameTree');
      const { executionContextId } = await cdp(tabId, 'Page.createIsolatedWorld', { frameId: frameTree.frame.id, worldName: 'gary-browser' });
      worlds.set(tabId, executionContextId);
    }
    let r;
    try {
      r = await cdp(tabId, 'Runtime.evaluate', { expression, contextId: worlds.get(tabId), returnByValue: true, awaitPromise: true });
    } catch (e) {
      if (fresh || !/Cannot find context/i.test(e.message)) throw e;
      continue;
    }
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    if (r.result.value?.error) throw new Error(r.result.value.error);
    return r.result.value;
  }
}

const cap = (s, n = 100_000) => (s.length > n ? `${s.slice(0, n)}\n\n… ${s.length}자 중 ${n}자만` : s);

async function tabOf(args) {
  const id = args.tabId;
  if (id == null) throw new Error('탭 번호가 없습니다. open 으로 탭을 먼저 열거나 tabs 로 번호를 확인하세요');
  await chrome.tabs.get(id).catch(() => { throw new Error(`탭 ${id} 이 없습니다(닫혔을 수 있음). tabs 로 확인하세요`); });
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

// 화면에 보이는 누를 수 있는 요소 목록. 요소는 격리 맥락의 표에만 두고 페이지에는 표시를 남기지 않는다
// (페이지가 ref 를 다른 요소로 옮기지 못하게). ref 는 「s스냅샷번호:e번호」. 스냅샷 번호는 모든 탭 · 페이지를 통틀어 한 번만 쓰므로
// 지난 페이지나 다른 탭의 ref 가 지금 페이지의 다른 요소를 가리키지 않는다(서비스 워커 · 확장이 다시 떠도 이어 세도록 로컬 저장소에 둔다).
// ponytail: iframe 안 요소는 못 본다. 필요해지면 프레임별 격리 맥락으로 넓힌다.
let gen = 0;
const genReady = chrome.storage.local.get('gen').then((v) => { gen = v.gen || 0; });
async function nextGen() {
  await genReady;
  chrome.storage.local.set({ gen: ++gen });
  return gen;
}
const SNAPSHOT = (gen) => String.raw`(() => {
  const gb = (globalThis.gb ??= { snaps: new Map() });
  const gen = ${gen}, els = [], out = [];
  gb.snaps.set(gen, els);
  if (gb.snaps.size > 5) gb.snaps.delete(gb.snaps.keys().next().value); // 이 페이지의 최근 다섯 스냅샷 ref 만 받는다
  const sel = 'a[href],button,input,textarea,select,summary,[role=button],[role=link],[role=checkbox],[role=radio],[role=tab],[role=menuitem],[role=option],[role=switch],[contenteditable=""],[contenteditable=true],[onclick]';
  const visit = (root) => {
    for (const el of root.querySelectorAll(sel)) {
      const r = el.getBoundingClientRect(), st = getComputedStyle(el);
      if (!r.width || !r.height || st.visibility === 'hidden' || st.display === 'none') continue;
      els.push(el);
      const secret = el.type === 'password';
      const name = (el.getAttribute('aria-label') || el.innerText || (secret ? '' : el.value) || el.placeholder || el.title || el.alt || '').trim().replace(/\s+/g, ' ').slice(0, 80);
      const role = el.getAttribute('role') || el.tagName.toLowerCase() + (el.type && el.tagName !== 'BUTTON' ? ':' + el.type : '');
      const where = r.top < 0 || r.top > innerHeight ? ' (화면 밖)' : '';
      out.push('s' + gen + ':e' + els.length + ' ' + role + ' "' + name + '"' + where);
      if (els.length >= 500) return true;
    }
    for (const host of root.querySelectorAll('*')) if (host.shadowRoot && visit(host.shadowRoot)) return true; // 열린 섀도 DOM 안까지
  };
  const full = visit(document);
  return location.href + '\n' + document.title + '\n\n' + out.join('\n') + (full ? '\n… 500개에서 멈춤' : '');
})()`;

// 페이지로 보내는 식은 String.raw 로 쓴다(그냥 템플릿이면 \n · \d 가 풀려 문법 오류 · 다른 정규식이 된다).
// ref 가 가리키는 요소를 el 로 두고 body 를 돌리는 식. 사라진 요소 · 지난 스냅샷은 오류로 돌려준다.
const atRef = (ref, body) => String.raw`(() => {
  const m = /^s(\d+):e(\d+)$/.exec(${JSON.stringify(String(ref))});
  if (!m) return { error: 'ref 는 snapshot 이 준 꼴(예: s3:e12) 그대로 적으세요' };
  const el = globalThis.gb?.snaps.get(+m[1])?.[m[2] - 1];
  if (!el) return { error: 'ref 를 찾지 못했습니다. 페이지가 새로 열렸거나 오래된 스냅샷입니다. snapshot 을 다시 하세요' };
  if (!el.isConnected) return { error: '그 요소가 페이지에서 사라졌습니다. snapshot 을 다시 하세요' };
  ${body}
})()`;

// 요소를 화면 가운데로 옮기고, 그 점을 실제로 그 요소(또는 그 요소의 label)가 받는지 확인한다. 다른 요소가 덮고 있으면 누르지 않는다.
const center = (tabId, ref) => iso(tabId, atRef(ref, `
  el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
  const root = el.getRootNode(), hit = (root.elementFromPoint ? root : document).elementFromPoint(x, y);
  if (!hit || !(el.contains(hit) || [...(el.labels || [])].some((l) => l.contains(hit))))
    return { error: '그 자리를 다른 요소(' + (hit ? hit.tagName.toLowerCase() : '없음') + ')가 덮고 있어 누르지 않았습니다. screenshot 으로 확인하세요' };
  return { x, y };`));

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
    const [all, win] = await Promise.all([chrome.tabs.query({}), chrome.windows.getLastFocused().catch(() => null)]);
    // * 는 마지막으로 초점을 받은 창의 보이는 탭 하나만
    return { text: cap(all.map((t) => `${t.id}${t.active && t.windowId === win?.id ? ' *' : ''} ${t.title} — ${t.url}`).join('\n')) };
  },
  async open({ url, tabId }) {
    url = webUrl(url);
    let t = tabId != null ? await chrome.tabs.update(tabId, { url }) : await chrome.tabs.create({ url, active: false });
    let note = '';
    if (tabId == null) await intoAiGroup(t.id).catch((e) => { note = `\n(「AI」 묶음에 넣지 못했습니다: ${e.message})`; });
    await sleep(300);
    await waitLoad(t.id);
    t = await chrome.tabs.get(t.id);
    return { text: `tabId ${t.id}\n${t.title}\n${t.url}${note}`, tabId: t.id }; // 중계기가 tabId 로 이 에이전트의 마지막 탭을 기억한다
  },
  async read(a) {
    const v = await iso(await tabOf(a), `({ url: location.href, title: document.title, text: document.body ? document.body.innerText : '' })`);
    return { text: cap(`${v.url}\n${v.title}\n\n${v.text}`, 30_000) };
  },
  async snapshot(a) {
    return { text: await iso(await tabOf(a), SNAPSHOT(await nextGen())) };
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
  // 페이지 안 execCommand 는 사람이 친 것처럼 input 이벤트를 내고 뒤 탭에서도 된다. 안 되는 칸은 선택 영역을 바꿔 넣는다.
  async type(a) {
    const id = await tabOf(a);
    if (a.ref) await mouseClick(id, await center(id, a.ref));
    const insert = `
      if (!el || el === document.body) return 'nofocus';
      if (el.disabled || el.readOnly) return { error: '읽기 전용이거나 꺼진 칸이라 입력하지 않았습니다' };
      const text = ${JSON.stringify(String(a.text))};
      if (document.execCommand('insertText', false, text)) return 'typed';
      if (!('value' in el)) return { error: '이 요소에는 글자를 넣지 못했습니다' };
      if (el.selectionStart != null) el.setRangeText(text, el.selectionStart, el.selectionEnd, 'end');
      else { const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set; set ? set.call(el, el.value + text) : (el.value += text); }
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return 'set';`;
    const how = await iso(id, a.ref ? atRef(a.ref, `el.focus(); ${insert}`) : `(() => { const el = document.activeElement; ${insert} })()`);
    if (how === 'nofocus') throw new Error('입력할 칸이 선택돼 있지 않습니다. ref 로 칸을 지정하세요');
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
    const y = await iso(await tabOf(a), `(() => { const s = document.scrollingElement || document.body; s.scrollTop += ${Number(a.dy ?? 600)}; return Math.round(s.scrollTop) + ' / ' + (s.scrollHeight - innerHeight); })()`);
    return { text: `스크롤 위치 ${y}` };
  },
  async screenshot(a) {
    const r = await cdp(await tabOf(a), 'Page.captureScreenshot', { format: 'jpeg', quality: 70 });
    return { image: r.data, mime: 'image/jpeg' };
  },
  async eval(a) {
    const v = await js(await tabOf(a), a.expression); // 에이전트가 적은 식은 페이지 쪽 맥락에서(페이지 변수를 쓰려고)
    return { text: cap(typeof v === 'string' ? v : JSON.stringify(v, null, 1) ?? 'undefined') };
  },
  async close(a) {
    const id = await tabOf(a); // 번호 없이 부르면 중계기가 이 에이전트가 연 탭일 때만 채운다
    await chrome.tabs.remove(id);
    return { text: '닫았습니다' };
  },
};
