// gary-browser 중계기: 에이전트(MCP) ↔ 브라우저 확장(WebSocket) · 맥 앱(agent-desktop) 을 내 맥 안에서만 잇는다.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { WebSocketServer } from 'ws';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { PORT, httpAllowed, wsAllowed, pickBrowser, macBlocked } from './lib.mjs';

const HOME = process.env.GARY_BROWSER_HOME || path.join(os.homedir(), '.gary-browser');
fs.mkdirSync(HOME, { recursive: true, mode: 0o700 });
fs.chmodSync(HOME, 0o700);
const TOKEN_FILE = path.join(HOME, 'token');
if (!fs.existsSync(TOKEN_FILE)) fs.writeFileSync(TOKEN_FILE, crypto.randomBytes(24).toString('base64url'), { mode: 0o600 });
const TOKEN = fs.readFileSync(TOKEN_FILE, 'utf8').trim();
const LOG = path.join(HOME, 'activity.jsonl');
const AGENT_DESKTOP = ['/opt/homebrew/bin/agent-desktop', '/usr/local/bin/agent-desktop'].find((p) => fs.existsSync(p));

// 활동 기록: 도구 이름·대상·성공 여부·시각만. 인자 값(입력한 글자·주소)은 남기지 않는다.
// ponytail: 파일이 계속 자란다. 커지면 날짜별 파일이나 크기 제한으로 바꾼다.
const log = (tool, target, ok, t0) =>
  fs.appendFile(LOG, JSON.stringify({ t: new Date().toISOString(), tool, target, ok, ms: Date.now() - t0 }) + '\n', () => {});

// ── 브라우저 연결 ─────────────────────────────────────────
const browsers = new Map(); // 이름 → { ws, info, pending }
let seq = 0;

function call(name, tool, args, timeoutMs = 60_000) {
  const b = browsers.get(name);
  return new Promise((resolve, reject) => {
    const id = ++seq;
    const timer = setTimeout(() => {
      b.pending.delete(id);
      reject(new Error(`${name}: ${tool} 응답이 ${timeoutMs / 1000}초 안에 오지 않았습니다`));
    }, timeoutMs);
    b.pending.set(id, { resolve, reject, timer });
    b.ws.send(JSON.stringify({ id, tool, args }));
  });
}

function drop(name, ws) {
  const b = browsers.get(name);
  if (!b || b.ws !== ws) return;
  for (const p of b.pending.values()) {
    clearTimeout(p.timer);
    p.reject(new Error(`${name} 연결이 끊겼습니다`));
  }
  browsers.delete(name);
}

function onExtension(ws) {
  let name = null;
  ws.on('message', (data) => {
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (m.type === 'hello') {
      const want = String(m.name || '').trim().slice(0, 40);
      const taken = browsers.get(want);
      if (!want) return ws.send(JSON.stringify({ type: 'error', message: '브라우저 이름이 비어 있습니다' }));
      if (taken && taken.ws !== ws) return ws.send(JSON.stringify({ type: 'error', message: `「${want}」 이름을 다른 브라우저가 쓰고 있습니다` }));
      if (name && name !== want) drop(name, ws);
      name = want;
      browsers.set(name, { ws, info: { kind: m.browser, version: m.version, since: new Date().toISOString() }, pending: new Map() });
      return ws.send(JSON.stringify({ type: 'welcome', name }));
    }
    const p = name && browsers.get(name)?.pending.get(m.id);
    if (!p) return;
    clearTimeout(p.timer);
    browsers.get(name).pending.delete(m.id);
    m.ok ? p.resolve(m.result) : p.reject(new Error(m.error));
  });
  ws.on('close', () => name && drop(name, ws));
}

// ── MCP 도구 ─────────────────────────────────────────────
const err = (text) => ({ isError: true, content: [{ type: 'text', text }] });
const toContent = (r) =>
  r?.image
    ? { content: [{ type: 'image', data: r.image, mimeType: r.mime || 'image/jpeg' }] }
    : { content: [{ type: 'text', text: typeof r?.text === 'string' ? r.text : JSON.stringify(r) }] };

const BROWSER = z.string().optional().describe('브라우저 이름(list_browsers). 하나만 연결돼 있으면 생략. 여럿인데 어느 것인지 모르면 사용자에게 물어볼 것');
const TAB = z.number().int().optional().describe('탭 번호. 생략하면 이 브라우저에서 마지막으로 연 탭');

const BROWSER_TOOLS = {
  tabs: ['열린 탭 목록(번호 · 제목 · 주소). * 는 사용자가 보고 있는 탭', {}],
  open: ['주소를 연다. tabId 가 없으면 사용자가 보던 탭은 그대로 두고 「AI」 묶음에 새 탭을 뒤에 연다', { url: z.string(), tabId: TAB }],
  read: ['페이지 글 전체를 읽는다(주소 · 제목 · 본문)', { tabId: TAB }],
  snapshot: ['누를 수 있는 요소 목록을 ref(e1, e2 …)와 함께 돌려준다. click · type 전에 쓴다', { tabId: TAB }],
  click: ['ref(snapshot) 또는 화면 좌표를 누른다(사람이 누른 것과 같은 입력)', { tabId: TAB, ref: z.string().optional(), x: z.number().optional(), y: z.number().optional() }],
  type: ['글자를 입력한다. ref 를 주면 그 칸을 먼저 누른다. submit 이면 끝에 Enter', { tabId: TAB, text: z.string(), ref: z.string().optional(), submit: z.boolean().optional() }],
  key: ['키 하나를 누른다: Enter Tab Escape Backspace Delete Space ArrowUp/Down/Left/Right PageUp PageDown Home End', { tabId: TAB, key: z.string() }],
  scroll: ['페이지를 스크롤한다. dy 양수면 아래로(기본 600)', { tabId: TAB, dy: z.number().optional() }],
  screenshot: ['탭 화면 사진(JPEG)', { tabId: TAB }],
  eval: ['페이지에서 자바스크립트 식을 실행하고 값을 돌려준다', { tabId: TAB, expression: z.string() }],
  close: ['탭을 닫는다', { tabId: TAB }],
};

function buildServer() {
  const s = new McpServer({ name: 'gary-browser', version: '0.1.0' });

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
    browsers.get(pick.name).ws.send(JSON.stringify({ type: 'reload' }));
    return { content: [{ type: 'text', text: `${pick.name} 확장을 다시 불러옵니다` }] };
  });

  for (const [tool, [description, shape]] of Object.entries(BROWSER_TOOLS)) {
    s.registerTool(tool, { description, inputSchema: { browser: BROWSER, ...shape } }, async ({ browser, ...args }) => {
      const pick = pickBrowser([...browsers.keys()], browser);
      if (pick.error) return err(pick.error);
      const t0 = Date.now();
      try {
        const r = await call(pick.name, tool, args);
        log(tool, pick.name, true, t0);
        return toContent(r);
      } catch (e) {
        log(tool, pick.name, false, t0);
        return err(e.message);
      }
    });
  }

  if (AGENT_DESKTOP) {
    s.registerTool('mac', {
      description: '이 맥의 앱을 agent-desktop 으로 조작한다. args 는 명령 인자 배열(예: ["snapshot","--app","Calculator"]). 처음이면 ["skills","get","desktop"] 로 사용법을 읽을 것. 비밀번호 · 키체인 · 시스템 설정 앱은 막혀 있다',
      inputSchema: { args: z.array(z.string()).min(1) },
    }, async ({ args }) => {
      const hit = macBlocked(args);
      if (hit) return err(`막힌 앱이라 조작하지 않습니다: ${hit}`);
      const t0 = Date.now();
      return new Promise((resolve) => execFile(AGENT_DESKTOP, args, { timeout: 60_000, maxBuffer: 16 << 20 }, (e, out, errOut) => {
        log('mac', 'this-mac', !e, t0);
        resolve(e ? err(String(errOut || out || e.message).slice(0, 8000)) : { content: [{ type: 'text', text: out.slice(0, 200_000) }] });
      }));
    });
  }
  return s;
}

// ── HTTP · WebSocket ─────────────────────────────────────
const server = http.createServer(async (req, res) => {
  if (new URL(req.url, 'http://x').pathname !== '/mcp') return res.writeHead(404).end();
  const gate = httpAllowed(req.headers, TOKEN);
  if (!gate.ok) return res.writeHead(403).end(`forbidden: ${gate.why}`);
  if (req.method !== 'POST') return res.writeHead(405, { Allow: 'POST' }).end();
  const mcp = buildServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on('close', () => { transport.close(); mcp.close(); });
  try {
    await mcp.connect(transport);
    await transport.handleRequest(req, res);
  } catch (e) {
    if (!res.headersSent) res.writeHead(500).end(String(e.message));
  }
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 32 << 20 });
server.on('upgrade', (req, socket, head) => {
  if (new URL(req.url, 'http://x').pathname !== '/ext' || !wsAllowed(req.headers)) {
    socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
    return;
  }
  wss.handleUpgrade(req, socket, head, onExtension);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`gary-browser 중계기: http://127.0.0.1:${PORT}/mcp · 확장 ws://127.0.0.1:${PORT}/ext · 맥 앱 ${AGENT_DESKTOP ? '가능' : '불가'}`);
});
