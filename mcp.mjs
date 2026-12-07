// 에이전트(Claude Code · Codex)가 띄우는 MCP 입구(표준입출력). 중계기 통로(~/.gary-browser/mcp.sock)로 잇는다.
// 중계기가 다시 켜지면(설치 다시 하기 · 죽었다 살아남) 1초마다 다시 붙고, 에이전트가 처음 보낸 initialize 를 다시 보내 같은 세션처럼 잇는다.
// 끊긴 사이의 요청은 다시 보내지 않고 오류로 돌려준다(누르기 같은 동작이 두 번 되지 않게).
import net from 'node:net';
import readline from 'node:readline';
import { MCP_SOCK } from './lib.mjs';

const START = 'launchctl kickstart gui/$(id -u)/com.gary.browser';
let sock = null, once = false, init = null, initialized = null;
const pending = new Set(); // 중계기에 보내고 답을 기다리는 에이전트 요청 id
const fail = (id, message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32000, message } }) + '\n');
const parse = (line) => { try { return JSON.parse(line); } catch { return null; } };

function connect() {
  const s = net.connect(MCP_SOCK);
  s.on('connect', () => {
    if (once && init) {
      s.write(JSON.stringify({ ...init, id: 'gb-reinit' }) + '\n');
      if (initialized) s.write(initialized + '\n');
    }
    sock = s;
    if (!once) { once = true; early.splice(0).forEach(forward); } // 처음 붙기 전에 온 줄(initialize 등)
  });
  readline.createInterface({ input: s }).on('line', (line) => {
    const m = parse(line);
    if (m?.id === 'gb-reinit') return; // 다시 붙으며 보낸 initialize 의 답은 에이전트에게 넘기지 않는다
    if (m && m.id != null && !m.method) pending.delete(m.id);
    process.stdout.write(line + '\n');
  });
  s.on('error', (e) => {
    if (once) return;
    process.stderr.write(`gary-browser 중계기에 닿지 않습니다(${e.code}). 켜기: ${START}\n`);
    process.exit(1);
  });
  s.on('close', () => {
    if (sock === s) {
      sock = null;
      for (const id of pending) fail(id, '중계기가 다시 켜지는 중이라 이 호출의 답을 받지 못했습니다. 브라우저에서는 실행됐을 수 있으니 확인한 뒤 다시 부르세요');
      pending.clear();
    }
    setTimeout(connect, 1000);
  });
}

function forward(line) {
  const m = parse(line);
  if (m?.method === 'initialize') init = m;
  if (m?.method === 'notifications/initialized') initialized = line;
  const request = m && m.id != null && m.method;
  if (!sock) return request && fail(m.id, `gary-browser 중계기에 닿지 않습니다. 잠시 뒤 다시 부르세요(켜기: ${START})`);
  if (request) pending.add(m.id);
  sock.write(line + '\n');
}
const early = [];
readline.createInterface({ input: process.stdin })
  .on('line', (line) => (once ? forward(line) : early.push(line)))
  .on('close', () => process.exit(0));

connect();
