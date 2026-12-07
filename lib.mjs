// 중계기 · 다리 · MCP 입구가 함께 쓰는 값과 순수 판단 함수. 네트워크·파일을 만지지 않아 test.mjs 에서 그대로 시험한다.
import os from 'node:os';
import path from 'node:path';

// 통로는 내 계정 폴더(700) 안의 소켓 파일 둘뿐이다. 네트워크 포트는 열지 않는다.
export const HOME = path.join(os.homedir(), '.gary-browser');
export const MCP_SOCK = path.join(HOME, 'mcp.sock'); // 에이전트(MCP) 입구
export const EXT_SOCK = path.join(HOME, 'ext.sock'); // 브라우저 확장(다리) 입구
// extension/manifest.json 의 "key" 로 고정된 확장 ID. 크롬 다리 등록 파일의 allowed_origins 에 들어간다.
export const EXT_ID = 'piginbpdnhjhnomfikamojjppcjhabol';

// 크롬 네이티브 메시지 틀: 4바이트 길이(리틀 엔디언) + JSON 글.
export function frame(text) {
  const body = Buffer.from(text, 'utf8');
  const head = Buffer.alloc(4);
  head.writeUInt32LE(body.length);
  return Buffer.concat([head, body]);
}
// 쌓인 바이트에서 다 도착한 메시지만 꺼내고, 덜 온 나머지는 rest 로 돌려준다.
export function unframe(buf) {
  const messages = [];
  while (buf.length >= 4 && buf.length >= 4 + buf.readUInt32LE(0)) {
    const n = buf.readUInt32LE(0);
    messages.push(buf.subarray(4, 4 + n).toString('utf8'));
    buf = buf.subarray(4 + n);
  }
  return { messages, rest: buf };
}

// 이름이 없으면 하나일 때만 고르고, 여럿이면 짐작하지 않고 되묻게 한다.
export function pickBrowser(names, wanted) {
  if (!names.length) return { error: '연결된 브라우저가 없습니다. 브라우저에서 gary-browser 확장이 켜져 있는지 확인하세요.' };
  if (wanted) {
    if (names.includes(wanted)) return { name: wanted };
    return { error: `「${wanted}」 브라우저가 없습니다. 연결된 브라우저: ${names.join(', ')}` };
  }
  if (names.length === 1) return { name: names[0] };
  return { error: `브라우저가 ${names.length}개 연결돼 있습니다(${names.join(', ')}). 어느 브라우저인지 사용자에게 묻고 browser 에 이름을 넣으세요.` };
}

// 맥 앱 막기: 인자 글자가 아니라 「실제로 손댈 앱」의 이름 · 번들 ID 로 판단한다.
// 띄어쓰기 · 점 · 대소문자를 지우고 비교해 「System Settings」 · com.apple.systempreferences · 「시스템 설정」을 같이 잡는다.
const BLOCK = ['keychain', '키체인', 'passwords', '암호', 'systemsettings', 'systempreferences', '시스템설정', '시스템환경설정',
  '1password', 'onepassword', 'bitwarden', 'lastpass', 'dashlane', 'securityagent', 'coreauth'];
const norm = (s) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
export function blockedApp(...names) {
  for (const n of names) {
    const k = norm(n);
    const hit = k && BLOCK.find((w) => k.includes(w));
    if (hit) return hit;
  }
  return null;
}
// 읽기만 허용하는 앱: 글자를 치면 임의 명령이 돌거나(터미널 · 스크립트 · 단축어 · 편집기) 에이전트 권한을 스스로 승인할 수 있는 앱(Claude · Codex).
const READ_ONLY = ['terminal', '터미널', 'iterm', 'ghostty', 'warp', 'wezterm', 'alacritty', 'kitty', 'scripteditor', '스크립트편집기',
  'shortcuts', '단축어', 'automator', 'claude', 'codex', 'vscode', 'visualstudiocode', 'cursor', 'jetbrains', 'intellij', 'pycharm', 'webstorm', 'zed'];
export const READ_CMDS = new Set(['snapshot', 'find', 'get', 'is', 'screenshot', 'list-surfaces', 'list-windows', 'list-apps', 'wait']);
export function readOnlyApp(...names) {
  for (const n of names) {
    const k = norm(n);
    const hit = k && READ_ONLY.find((w) => k.includes(w));
    if (hit) return hit;
  }
  return null;
}
export const sameApp = (a, b) => !!norm(a) && norm(a) === norm(b);

// 통째로 막는 명령 · 플래그. 앱 대상이 없거나(클립보드 · 알림), 파일을 쓰거나, 프로그램을 인자 · 포트와 함께 띄우는 길이다.
const DENY_CMD = {
  batch: 'batch 는 막아 두었습니다. 명령을 하나씩 부르세요',
  'clipboard-get': '클립보드 읽기는 막아 두었습니다(복사한 비밀번호가 있을 수 있음)',
  'list-notifications': '알림 읽기는 막아 두었습니다(인증 문자가 있을 수 있음)',
  'notification-action': '알림 단추 누르기는 막아 두었습니다',
  'key-down': '키 누른 채 두기는 막아 두었습니다', 'key-up': '키 누른 채 두기는 막아 두었습니다',
  'mouse-down': '마우스 누른 채 두기는 막아 두었습니다', 'mouse-up': '마우스 누른 채 두기는 막아 두었습니다',
  session: 'session 은 막아 두었습니다', trace: 'trace 는 막아 두었습니다', 'cursor-overlay': 'cursor-overlay 는 막아 두었습니다',
};
const DENY_FLAG = ['--trace', '--screenshot', '--debug', '--session', '--agent-id', '--out', '--arg', '--env', '--cwd', '--cdp', '--guide', '--request', '--screen', '--force'];
// 앱을 건드리지 않는 명령. 대상 없이 불러도 된다.
const NO_TARGET = new Set(['skills', 'version', 'status', 'permissions', 'list-apps', 'list-windows', 'list-displays', 'help', 'wait',
  'clipboard-set', 'clipboard-clear', 'open-system-surface', 'dismiss-notification', 'dismiss-all-notifications']);
// 대상 없이 부르면 맨 앞 앱을 읽기만 하는 명령. 그 밖의 조작은 대상을 꼭 적게 한다(검사와 실행 사이에 맨 앞 앱이 바뀔 수 있어서).
const READ_FRONT = new Set(['snapshot', 'find', 'screenshot', 'list-surfaces']);
const REF = /@([A-Za-z0-9_-]+):e\d+/g;
const POINT = /^-?\d+(\.\d+)?,-?\d+(\.\d+)?$/;

// agent-desktop 인자에서 대상을 고르는 부분만 꺼낸다. 앱 이름 · 창 · 맨 앞 앱은 실행 시점에 server.mjs 가 목록으로 푼다.
export function macPlan(args) {
  const [cmd, ...rest] = args;
  if (DENY_CMD[cmd]) return { refuse: DENY_CMD[cmd] };
  const p = { apps: [], windows: [], pids: [], snaps: [], points: [], frontmost: false };
  let x = null, y = null;
  for (let i = 0; i < rest.length; i++) {
    const eq = rest[i].match(/^(--[\w-]+)=([\s\S]*)$/);
    const flag = eq ? eq[1] : rest[i];
    const val = () => (eq ? eq[2] : rest[++i] ?? '');
    if (DENY_FLAG.includes(flag)) return { refuse: `${flag} 는 막아 두었습니다` };
    if (flag === '--surface' && /notification/.test(eq ? eq[2] : rest[i + 1] ?? '')) return { refuse: '알림 센터 읽기는 막아 두었습니다(인증 문자가 있을 수 있음)' };
    if (flag === '--app') p.apps.push(val());
    else if (flag === '--window-id') p.windows.push(val());
    else if (flag === '--pid') p.pids.push(val());
    else if (['--xy', '--from-xy', '--to-xy'].includes(flag)) {
      const v = val();
      if (!POINT.test(v)) return { refuse: `${flag} 좌표를 읽지 못했습니다: ${v}` };
      p.points.push(v.split(',').map(Number));
    } else if (flag === '--x') x = Number(val());
    else if (flag === '--y') y = Number(val());
    else if (!rest[i].startsWith('-')) {
      if (cmd === 'launch' || cmd === 'close-app') p.apps.push(rest[i]); // 플래그 값이 섞여도 넓게 대조한다
      if (cmd === 'screenshot') return { refuse: 'screenshot 의 파일 경로는 막아 두었습니다(결과로 받으세요)' };
    }
  }
  if (x !== null || y !== null) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return { refuse: '--x · --y 좌표를 읽지 못했습니다' };
    p.points.push([x, y]);
  }
  for (const a of rest) for (const m of a.matchAll(REF)) p.snaps.push(m[1]);
  const named = p.apps.length + p.windows.length + p.pids.length + p.snaps.length + p.points.length;
  if (!named && !NO_TARGET.has(cmd)) {
    if (!READ_FRONT.has(cmd)) return { refuse: `${cmd} 는 대상을 적어야 합니다(--app 또는 snapshot 의 ref)` };
    p.frontmost = true;
  }
  return p;
}
