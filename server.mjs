// gary-browser 중계기: 에이전트(MCP) ↔ 브라우저 확장(크롬 다리) · 맥 앱(agent-desktop) 을 내 맥 안에서만 잇는다.
// 입구는 내 계정 폴더(700) 안의 소켓 파일 둘뿐이다. 네트워크 포트를 열지 않으므로 웹페이지 · 다른 계정 · 격리된 앱은 닿지 못하고, 열쇠도 필요 없다.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import readline from 'node:readline';
import { execFile, execFileSync } from 'node:child_process';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { HOME, MCP_SOCK, EXT_SOCK, pickBrowser, tabFor, blockedApp, readOnlyApp, READ_CMDS, sameApp, macPlan } from './lib.mjs';

process.umask(0o077); // 이 프로세스가 만드는 파일 · 소켓은 내 계정만
fs.mkdirSync(HOME, { recursive: true });
fs.chmodSync(HOME, 0o700);
const LOG = path.join(HOME, 'activity.jsonl');
const AGENT_DESKTOP = ['/opt/homebrew/bin/agent-desktop', '/usr/local/bin/agent-desktop'].find((p) => fs.existsSync(p));
// 맥 앱 막기는 agent-desktop 1.0.2 의 명령 · 플래그 60개를 모두 읽고 짰다. 판이 바뀌면 새 플래그가 대상을 고를 수 있으니
// 규칙을 다시 보기 전까지 mac 도구는 아무것도 실행하지 않는다. 다시 봤으면 이 값을 올린다.
const AD_REVIEWED = '1.0.2';
let AD_VERSION = null;
try { AD_VERSION = AGENT_DESKTOP && String(execFileSync(AGENT_DESKTOP, ['--version'], { timeout: 10_000 })).trim().split(/\s+/).pop(); } catch {}

// 활동 기록: 도구 이름·대상·성공 여부·시각만. 인자 값(입력한 글자·주소)은 남기지 않는다.
// ponytail: 파일이 계속 자란다. 커지면 날짜별 파일이나 크기 제한으로 바꾼다.
const log = (tool, target, ok, t0) =>
  fs.appendFile(LOG, JSON.stringify({ t: new Date().toISOString(), tool, target, ok, ms: Date.now() - t0 }) + '\n', () => {});

// ── 브라우저 연결 ─────────────────────────────────────────
const browsers = new Map(); // 이름 → { sock, send, info, pending }
let seq = 0;

// 크롬은 다리→확장 메시지가 1MB 를 넘으면 연결을 끊는다(그 브라우저의 다른 호출까지 다 실패). 보내기 전에 거른다.
const TO_CHROME_MAX = 1_000_000;

function call(name, tool, args, timeoutMs = 60_000) {
  const b = browsers.get(name);
  return new Promise((resolve, reject) => {
    const id = ++seq;
    const size = Buffer.byteLength(JSON.stringify({ id, tool, args }));
    if (size > TO_CHROME_MAX) return reject(new Error(`${tool} 인자가 너무 큽니다(${size}바이트, 브라우저로 보낼 수 있는 것은 1MB 아래). 나눠서 보내세요`));
    const timer = setTimeout(() => {
      b.pending.delete(id);
      reject(new Error(`${name}: ${tool} 응답이 ${timeoutMs / 1000}초 안에 오지 않았습니다. 브라우저에서는 실행됐을 수 있으니 결과를 확인한 뒤 다시 부르세요`));
    }, timeoutMs);
    b.pending.set(id, { resolve, reject, timer });
    b.send({ id, tool, args });
  });
}

function drop(name, sock) {
  const b = browsers.get(name);
  if (!b || b.sock !== sock) return;
  for (const p of b.pending.values()) {
    clearTimeout(p.timer);
    p.reject(new Error(`${name} 연결이 끊겼습니다`));
  }
  browsers.delete(name);
}

// 확장 하나 = 다리 하나 = 통로 연결 하나. 한 줄에 JSON 하나씩 주고받는다.
function onExtension(sock) {
  let name = null;
  const send = (m) => sock.write(JSON.stringify(m) + '\n');
  sock.on('error', () => {});
  sock.on('close', () => name && drop(name, sock));
  readline.createInterface({ input: sock }).on('line', (line) => {
    let m;
    try { m = JSON.parse(line); } catch { return; }
    if (!m || typeof m !== 'object') return; // null · 숫자 한 줄로 중계기가 죽지 않게
    if (m.type === 'hello') {
      const want = String(m.name || '').trim().slice(0, 40);
      const taken = browsers.get(want);
      if (!want) return send({ type: 'error', message: '브라우저 이름이 비어 있습니다' });
      if (taken && taken.sock !== sock) return send({ type: 'error', message: `「${want}」 이름을 다른 브라우저가 쓰고 있습니다` });
      if (name && name !== want) drop(name, sock);
      name = want;
      const info = { kind: m.browser, version: m.version, since: taken?.info.since || new Date().toISOString() };
      if (taken) taken.info = info; // 같은 연결이 같은 이름으로 다시 인사 → 진행 중인 호출은 그대로 둔다
      else browsers.set(name, { sock, send, info, pending: new Map() });
      return send({ type: 'welcome', name });
    }
    const p = name && browsers.get(name)?.pending.get(m.id);
    if (!p) return;
    clearTimeout(p.timer);
    browsers.get(name).pending.delete(m.id);
    m.ok ? p.resolve(m.result) : p.reject(new Error(m.error));
  });
}

// ── MCP 도구 ─────────────────────────────────────────────
const err = (text) => ({ isError: true, content: [{ type: 'text', text }] });
const toContent = (r) =>
  r?.image
    ? { content: [{ type: 'image', data: r.image, mimeType: r.mime || 'image/jpeg' }] }
    : { content: [{ type: 'text', text: typeof r?.text === 'string' ? r.text : JSON.stringify(r) }] };

const BROWSER = z.string().optional().describe('브라우저 이름(list_browsers). 하나만 연결돼 있으면 생략. 여럿인데 어느 것인지 모르면 사용자에게 물어볼 것');
const TAB = z.number().int().optional().describe('탭 번호. 생략하면 이 에이전트가 이 브라우저에서 마지막으로 open 한 탭');
const DIALOG = z.enum(['accept', 'dismiss']).optional().describe('이 동작으로 확인 · 경고 창이 뜨면 할 일. 기본은 취소(dismiss). 되돌릴 수 없는 일을 수락하기 전에는 사용자에게 먼저 물을 것');

const BROWSER_TOOLS = {
  tabs: ['열린 탭 목록(번호 · 제목 · 주소). * 는 사용자가 보고 있는 탭', {}],
  open: ['웹 주소(http · https)를 연다. 스킴이 없으면 https:// 를 붙인다. tabId 가 없으면 사용자가 보던 탭은 그대로 두고 「AI」 묶음에 새 탭을 뒤에 연다', { url: z.string(), tabId: TAB }],
  read: ['페이지 글 전체를 읽는다(주소 · 제목 · 본문)', { tabId: TAB }],
  snapshot: ['누를 수 있는 요소 목록을 ref(s1:e1 …)와 함께 돌려준다. click · type 전에 쓴다. ref 는 최근 다섯 스냅샷 것까지, 페이지가 새로 열리면 다시 찍는다', { tabId: TAB }],
  click: ['ref(snapshot) 또는 화면 좌표를 누른다(사람이 누른 것과 같은 입력). ref 자리를 다른 요소가 덮고 있으면 누르지 않는다', { tabId: TAB, ref: z.string().optional(), x: z.number().optional(), y: z.number().optional(), dialog: DIALOG }],
  type: ['글자를 입력한다. ref 를 주면 그 칸을 먼저 누른다. submit 이면 끝에 Enter', { tabId: TAB, text: z.string(), ref: z.string().optional(), submit: z.boolean().optional(), dialog: DIALOG }],
  key: ['키 하나를 누른다: Enter Tab Escape Backspace Delete Space ArrowUp/Down/Left/Right PageUp PageDown Home End', { tabId: TAB, key: z.string(), dialog: DIALOG }],
  scroll: ['페이지를 스크롤한다. dy 양수면 아래로(기본 600)', { tabId: TAB, dy: z.number().optional() }],
  screenshot: ['탭 화면 사진(JPEG)', { tabId: TAB }],
  eval: ['페이지에서 자바스크립트 식을 실행하고 값을 돌려준다', { tabId: TAB, expression: z.string() }],
  close: ['탭을 닫는다. tabId 를 생략하면 이 에이전트가 open 으로 새로 연 마지막 탭만 닫는다', { tabId: TAB }],
};

function buildServer() {
  const s = new McpServer({ name: 'gary-browser', version: '0.2.0' });
  const lastTab = new Map(); // 브라우저 이름 → 이 연결(에이전트)이 마지막으로 open 한 탭
  const mine = new Map(); // 브라우저 이름 → 이 연결이 새로 연 탭들

  s.registerTool('list_browsers', { description: '연결된 브라우저 이름 목록과 맥 앱 조작 가능 여부' }, async () => ({
    content: [{
      type: 'text',
      text: JSON.stringify({
        browsers: [...browsers].map(([name, b]) => ({ name, ...b.info })),
        mac: AGENT_DESKTOP ? 'mac 도구로 조작 가능' : 'agent-desktop 이 없어 맥 앱 조작 불가',
      }, null, 1),
    }],
  }));

  s.registerTool('reload_extension', { description: '확장 코드를 고친 뒤 그 브라우저의 gary-browser 확장을 다시 불러온다(몇 초 뒤 다시 연결됨)', inputSchema: { browser: BROWSER } }, async ({ browser }) => {
    const pick = pickBrowser([...browsers.keys()], browser);
    if (pick.error) return err(pick.error);
    browsers.get(pick.name).send({ type: 'reload' });
    return { content: [{ type: 'text', text: `${pick.name} 확장을 다시 불러옵니다` }] };
  });

  for (const [tool, [description, shape]] of Object.entries(BROWSER_TOOLS)) {
    s.registerTool(tool, { description, inputSchema: { browser: BROWSER, ...shape } }, async ({ browser, ...args }) => {
      const pick = pickBrowser([...browsers.keys()], browser);
      if (pick.error) return err(pick.error);
      const fill = tabFor(tool, args.tabId, lastTab.get(pick.name), mine.get(pick.name));
      if (fill.error) return err(fill.error);
      const t0 = Date.now();
      try {
        const r = await call(pick.name, tool, { ...args, ...fill });
        log(tool, pick.name, true, t0);
        const id = fill.tabId ?? args.tabId;
        if (tool === 'open' && r?.tabId != null) {
          lastTab.set(pick.name, r.tabId);
          if (args.tabId == null) mine.set(pick.name, (mine.get(pick.name) || new Set()).add(r.tabId));
        }
        if (tool === 'close') { mine.get(pick.name)?.delete(id); if (lastTab.get(pick.name) === id) lastTab.delete(pick.name); }
        return toContent(r);
      } catch (e) {
        log(tool, pick.name, false, t0);
        return err(e.message);
      }
    });
  }

  if (AGENT_DESKTOP) {
    s.registerTool('mac', {
      description: '이 맥의 앱을 agent-desktop 으로 조작한다. args 는 명령 인자 배열(예: ["snapshot","--app","Calculator","-i"]). 처음이면 ["skills","get","desktop"] 로 사용법을 읽을 것. ref 는 이 도구로 찍은 snapshot · find 의 것만 쓸 수 있고 batch 는 막혀 있다. 비밀번호 · 키체인 · 시스템 설정 · 비밀번호 관리자 앱은 실제 대상 앱을 확인해 막고, 터미널 · 스크립트 · 편집기 · Claude · Codex 앱은 읽기만 허용한다. 클립보드 · 알림 읽기와 파일을 쓰는 플래그도 막혀 있다',
      inputSchema: { args: z.array(z.string()).min(1) },
    }, async ({ args }) => {
      const t0 = Date.now();
      const check = await macCheck(args).catch((e) => ({ refuse: `대상 앱을 확인하지 못해 실행하지 않습니다: ${e.message}` }));
      if (check.refuse) { log(`mac ${args[0]}`, 'refused', false, t0); return err(check.refuse); }
      const r = await agentDesktop(args);
      log(`mac ${args[0]}`, check.names[0] || 'this-mac', r.ok, t0); // 명령 이름과 대상 앱만. 입력 글자는 남기지 않는다
      if (!r.ok) { const e = String(r.errOut || r.out || r.error); return err(e.length > 8000 ? `${e.slice(0, 8000)}\n… ${e.length}자 중 8000자만` : e); }
      let data; try { data = JSON.parse(r.out).data; } catch {}
      // 맨 앞 앱을 읽었는데 결과에 앱 이름이 없으면 무엇을 읽었는지 확인할 수 없다 → 돌려주지 않는다.
      if (check.front && !data?.app) return err('맨 앞 앱을 읽은 결과에 앱 이름이 없어 돌려주지 않습니다. --app 으로 대상을 적으세요');
      // 결과에 적힌 앱이 실행 전에 푼 대상과 다르면(맨 앞 앱이 그 사이 바뀜) 그 앱의 이름 · 번들 ID 를 다시 찾아 한 번 더 본다.
      let owner = check.names;
      if (data?.app && !owner.some((n) => sameApp(n, data.app))) {
        const apps = (await adList('list-apps').catch(() => null))?.apps;
        if (!apps) return err('결과에 적힌 앱을 확인하지 못해 돌려주지 않습니다');
        owner = [...owner, data.app, ...apps.filter((a) => sameApp(a.name, data.app)).flatMap((a) => [a.name, a.bundle_id])];
      }
      if (blockedApp(...owner)) return err(`막힌 앱(${data?.app})의 결과라 돌려주지 않습니다`);
      // ref 를 쓸 때 이 이름 · 번들 ID 전부로 다시 판단한다(VS Code 처럼 이름 「Code」 에는 막을 낱말이 없고 번들 ID 에만 있는 앱이 있다).
      if (data?.snapshot_id && owner.length) remember(data.snapshot_id, owner);
      // 화면 사진은 base64 글로 오므로 그림으로 돌려준다. 긴 결과는 잘렸다고 밝힌다(조용히 잘라 깨진 JSON 을 성공으로 돌려주지 않게).
      const content = [];
      let out = r.out;
      const b64 = typeof data?.image === 'string' ? data.image : typeof data?.base64 === 'string' ? data.base64 : typeof data?.data === 'string' ? data.data : null;
      if (b64) {
        content.push({ type: 'image', data: b64, mimeType: 'image/png' });
        out = out.replace(b64, `(그림 ${Math.round(b64.length * 0.75 / 1024)}KB 따로)`);
      }
      const MAX = 200_000;
      content.push({ type: 'text', text: out.length > MAX ? `${out.slice(0, MAX)}\n\n… ${out.length}자 중 ${MAX}자만 보냈습니다(JSON 이 잘림). --max-depth · --root · find 로 좁히세요` : out });
      return { content };
    });
  }
  return s;
}

// ── 맥 앱(agent-desktop) ─────────────────────────────────
const agentDesktop = (args) => new Promise((resolve) => execFile(AGENT_DESKTOP, args, { timeout: 60_000, maxBuffer: 16 << 20 },
  (e, out, errOut) => resolve({ ok: !e, out, errOut, error: e?.message })));
async function adList(cmd) {
  const r = await agentDesktop([cmd]);
  const d = JSON.parse(r.out);
  if (!d.ok) throw new Error(`${cmd} 실패`);
  return d.data;
}

// 이 도구로 찍은 스냅샷 id → 그 앱의 이름 · 번들 ID 들. ref(@id:eN)는 여기 있는 것만 받는다(다른 길로 찍은 막힌 앱의 ref 를 막으려고).
// ponytail: 중계기를 다시 켜면 비워진다 → snapshot 을 다시 하면 된다.
const snapApps = new Map();
function remember(id, names) {
  snapApps.set(id, names);
  if (snapApps.size > 500) snapApps.delete(snapApps.keys().next().value);
}

// 실행 전에 실제로 손댈 앱을 풀어 막힌 앱인지 본다. 대상을 모르면 실행하지 않는다.
async function macCheck(args) {
  if (AD_VERSION !== AD_REVIEWED) return { refuse: `agent-desktop 판이 ${AD_VERSION || '알 수 없음'} 입니다. 막는 규칙은 ${AD_REVIEWED} 에서 검토했으니, 규칙을 다시 확인하기 전에는 mac 을 실행하지 않습니다` };
  const p = macPlan(args);
  if (p.refuse) return p;
  const names = [];
  for (const id of p.snaps) {
    if (!snapApps.has(id)) return { refuse: `@${id} 는 이 도구로 찍은 스냅샷이 아닙니다. snapshot 을 다시 하세요` };
    names.push(...snapApps.get(id));
  }
  if (p.apps.length || p.windows.length || p.points.length || p.frontmost) {
    const { apps } = await adList('list-apps');
    const wins = p.windows.length || p.points.length || p.frontmost ? await adList('list-windows') : [];
    const ofPid = (pid) => apps.filter((a) => String(a.pid) === String(pid)).flatMap((a) => [a.name, a.bundle_id]);
    for (const v of p.apps) {
      const hits = apps.filter((a) => sameApp(a.name, v) || sameApp(a.bundle_id, v));
      // agent-desktop 은 이름 · 번들 ID 를 대소문자만 무시하고 똑같이 맞춘다(실측). 우리 대조(띄어쓰기 · 점까지 무시)가 더 넓으니
      // 여기서 못 푼 이름은 agent-desktop 도 못 찾는다 → 거부해 둔다. launch(아직 안 뜬 앱을 띄움)만 이름 글자로 대조한다.
      if (!hits.length && args[0] !== 'launch') return { refuse: `「${v}」 를 실행 중인 앱에서 찾지 못했습니다. list-apps 의 이름이나 번들 ID 를 그대로 쓰세요` };
      names.push(...hits.flatMap((a) => [a.name, a.bundle_id]), v);
    }
    for (const id of p.windows) {
      const w = wins.find((x) => x.id === id);
      if (!w) return { refuse: `창 ${id} 를 찾지 못했습니다. list-windows 로 다시 확인하세요` };
      names.push(w.app_name, ...ofPid(w.pid));
    }
    // 좌표 입력은 그 점을 덮는 보이는 창 전부를 본다(겹친 창 순서는 모르므로 넓게 막는다).
    for (const [x, y] of p.points) {
      const over = wins.filter((w) => w.visible && x >= w.bounds.x && x < w.bounds.x + w.bounds.width && y >= w.bounds.y && y < w.bounds.y + w.bounds.height);
      if (!over.length) return { refuse: `(${x}, ${y}) 를 덮는 창이 없습니다. 창 위 좌표만 누를 수 있습니다` };
      for (const w of over) names.push(w.app_name, ...ofPid(w.pid));
    }
    if (p.frontmost) {
      const f = wins.find((w) => w.is_focused);
      if (!f) return { refuse: '맨 앞 앱을 알 수 없습니다. --app 으로 대상 앱을 적으세요' };
      names.push(f.app_name, ...ofPid(f.pid));
    }
  }
  const hit = blockedApp(...names);
  if (hit) return { refuse: `막힌 앱이라 조작하지 않습니다: ${hit}` };
  const ro = !READ_CMDS.has(args[0]) && readOnlyApp(...names);
  if (ro) return { refuse: `읽기만 허용한 앱이라 ${args[0]} 는 하지 않습니다: ${ro}` };
  return { names, front: p.frontmost };
}

// ── 입구 두 개 ───────────────────────────────────────────
// 같은 소켓에서 다른 중계기가 살아 있으면 끝낸다(지우면 연결이 두 중계기로 갈라져 브라우저가 없는 것처럼 보인다).
const alive = (file) => new Promise((resolve) => {
  const c = net.connect(file).on('connect', () => { c.destroy(); resolve(true); }).on('error', () => resolve(false));
});
for (const file of [EXT_SOCK, MCP_SOCK]) {
  if (await alive(file)) { console.error(`다른 중계기가 이미 ${file} 에서 돌고 있어 끝냅니다`); process.exit(1); }
}
function listen(file, onConn) {
  fs.rmSync(file, { force: true }); // 지난 실행이 남긴 소켓 파일(위에서 아무도 안 받는 것을 확인함)
  net.createServer(onConn).listen(file);
}

listen(EXT_SOCK, onExtension);

// 에이전트 하나 = mcp.mjs 하나 = 연결 하나. 연결마다 MCP 서버를 따로 띄운다.
listen(MCP_SOCK, (sock) => {
  const mcp = buildServer();
  sock.on('error', () => {});
  sock.on('close', () => mcp.close().catch(() => {}));
  mcp.connect(new StdioServerTransport(sock, sock)).catch(() => sock.destroy());
});

console.log(`${new Date().toISOString()} gary-browser 중계기: 에이전트 ${MCP_SOCK} · 확장 ${EXT_SOCK} · 맥 앱 ${AGENT_DESKTOP ? '가능' : '불가'}`);
