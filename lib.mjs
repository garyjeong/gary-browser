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
  '1password', 'onepassword', 'bitwarden', 'lastpass', 'dashlane', 'securityagent', 'coreauth',
  'notificationcenter', 'usernoted', '알림센터']; // 알림 센터 · 알림 창: 인증 문자가 보인다
// NFKC: 한글이 자모로 풀린 이름(NFD)이나 전각 글자로 낱말 대조를 피하지 못하게 먼저 합친다.
const norm = (s) => String(s ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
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

// 통째로 막는 명령. 앱 대상이 없거나(클립보드 · 알림) 여러 명령을 한 번에 돌리는 길이다.
const DENY_CMD = {
  batch: 'batch 는 막아 두었습니다. 명령을 하나씩 부르세요',
  'clipboard-get': '클립보드 읽기는 막아 두었습니다(복사한 비밀번호가 있을 수 있음)',
  'list-notifications': '알림 읽기는 막아 두었습니다(인증 문자가 있을 수 있음)',
  'notification-action': '알림 단추 누르기는 막아 두었습니다',
  'dismiss-notification': '알림 지우기는 막아 두었습니다(보안 알림을 사용자 몰래 지울 수 있음)',
  'dismiss-all-notifications': '알림 지우기는 막아 두었습니다(보안 알림을 사용자 몰래 지울 수 있음)',
  'key-down': '키 누른 채 두기는 막아 두었습니다', 'key-up': '키 누른 채 두기는 막아 두었습니다',
  'mouse-down': '마우스 누른 채 두기는 막아 두었습니다', 'mouse-up': '마우스 누른 채 두기는 막아 두었습니다',
  session: 'session 은 막아 두었습니다', trace: 'trace 는 막아 두었습니다', 'cursor-overlay': 'cursor-overlay 는 막아 두었습니다',
};
// 플래그는 agent-desktop 1.0.2 의 --help 를 모두 읽고 검토한 것만 받는다. 목록에 없으면(모르는 · 숨은 · 새 플래그) 거부한다.
// 뺀 것: 파일을 쓰거나 읽는 것(--trace --screenshot --debug --out --image --file-url), 앱을 인자 · 환경 · 포트와 띄우는 것(--arg --env --cwd --cdp),
// 위험 단축키 · 강제 종료(--force), 다른 이름공간(--session --agent-id), 화면 전체(--screen), 권한 창(--request --guide),
// 알림 글 읽기(--notification), 제목 일부로 다른 앱 창 고르기(--title), 로그(-v --verbose --trace-strict).
const FLAGS = new Set([
  '--headed', '-w', '--wait-for', '--wait-for-gone', '--wait-timeout', '-h', '--help', '-V', '--version',
  '--app', '--window-id', '--root', '--surface', '--xy', '--from-xy', '--to-xy', '--x', '--y', '--from', '--to', '--element',
  '--max-depth', '--include-bounds', '-i', '--interactive-only', '--compact', '--skeleton', '--timeout-ms', '--force-electron-a11y',
  '--role', '--name', '--value', '--text', '--description', '--native-id', '--exact', '--state', '--count', '--first', '--last', '--nth', '--limit',
  '--property', '--direction', '--amount', '--duration', '--drop-delay', '--wait-for-scope', '--button', '--modifiers', '--dy', '--dx',
  '--width', '--height', '--timeout', '--no-attach', '--activate', '--window', '--event', '--menu', '--menu-closed', '--predicate', '--action',
]);
// 값으로 대상을 고르는 플래그. 이 값들만 따로 읽는다(ref 는 아래 REF 로 모든 칸에서 찾는다).
const TARGET_FLAGS = new Set(['--app', '--window-id', '--surface', '--xy', '--from-xy', '--to-xy']);
// 앱을 건드리지 않는 명령. 대상 없이 불러도 된다.
const NO_TARGET = new Set(['skills', 'version', 'status', 'permissions', 'list-apps', 'list-windows', 'list-displays', 'help', 'wait',
  'clipboard-set', 'clipboard-clear', 'open-system-surface']);
// 대상 없이 부를 수 있는 것은 맨 앞 앱 snapshot 하나뿐이다. 결과에 앱 이름이 찍혀 나와 실행 뒤에 다시 대조할 수 있어서다.
// 그 밖에는 대상을 꼭 적게 한다(검사와 실행 사이에 맨 앞 앱이 바뀔 수 있어서).
const READ_FRONT = new Set(['snapshot']);
// 붙여넣기 단축키: 클립보드 읽기를 막아도 붙여 넣고 읽으면 같다. 키 v 에 shift 말고 다른 수식키가 하나라도 붙으면 막는다
// (agent-desktop 은 cmd · command · meta · super · win · ctrl · control · alt · option · shift 를 받는다, 실측). 메뉴의 「붙여넣기」를 누르는 길은 남는다(README).
// agent-desktop 의 구분자는 + 뿐이지만(실측) - · 띄어쓰기도 구분자로 보고 넓게 막는다.
const PASTE = (combo) => { const k = String(combo).toLowerCase().split(/[+\s-]+/).filter(Boolean); return k.at(-1) === 'v' && k.slice(0, -1).some((m) => m !== 'shift'); };
// agent-desktop 은 「@아이디:e번호」 꼴만 받고 아이디는 대소문자를 가리지 않는다(실측). 그보다 넓게 잡아 놓치지 않는다.
const REF = /@([^\s:]+):e\d+/gi;
const POINT = /^-?\d+(\.\d+)?,-?\d+(\.\d+)?$/;
const NUM = /^-\d/; // 음수 값(--dy -3)은 플래그가 아니다

// agent-desktop 인자에서 대상을 고르는 부분만 꺼낸다. 앱 이름 · 창 · 맨 앞 앱은 실행 시점에 server.mjs 가 목록으로 푼다.
export function macPlan(args) {
  const [cmd, ...rest] = args;
  if (DENY_CMD[cmd]) return { refuse: DENY_CMD[cmd] };
  const p = { apps: [], windows: [], snaps: [], points: [], frontmost: false };
  let x = null, y = null, text = false, waitFor = false;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (!a.startsWith('-') || NUM.test(a)) {
      if (cmd === 'launch' || cmd === 'close-app') p.apps.push(a); // 플래그 값이 섞여도 넓게 대조한다
      if (cmd === 'screenshot') return { refuse: 'screenshot 의 파일 경로는 막아 두었습니다(결과로 받으세요)' };
      if (cmd === 'press' && PASTE(a)) return { refuse: '붙여넣기 단축키는 막아 두었습니다(클립보드 내용이 읽힐 수 있음)' };
      continue;
    }
    const [, flag, eqv] = a.match(/^(--?[\w-]+)(?:=([\s\S]*))?$/) || [];
    if (!FLAGS.has(flag)) return { refuse: `${a.split('=')[0]} 는 허용 목록에 없는 플래그라 막았습니다` };
    if (flag === '--text') text = true;
    if (['-w', '--wait-for', '--wait-for-gone'].includes(flag)) waitFor = true;
    const wheel = cmd === 'mouse-wheel' && (flag === '--x' || flag === '--y'); // move-window 의 --x · --y 는 창 위치라 점이 아니다
    if (!TARGET_FLAGS.has(flag) && !wheel) continue;
    // 대상을 고르는 값이 비었거나 다음 칸이 플래그면 거부한다. agent-desktop 과 다르게 읽을 여지를 남기지 않는다.
    const v = eqv ?? rest[++i];
    if (v === undefined || (eqv === undefined && v.startsWith('-') && !NUM.test(v))) return { refuse: `${flag} 의 값이 없습니다` };
    if (flag === '--app') p.apps.push(v);
    else if (flag === '--window-id') p.windows.push(v);
    else if (flag === '--surface') {
      if (/notification|actioncenter/.test(norm(v))) return { refuse: '알림 센터 읽기는 막아 두었습니다(인증 문자가 있을 수 있음)' };
    } else if (flag === '--x') x = Number(v);
    else if (flag === '--y') y = Number(v);
    else if (!POINT.test(v)) return { refuse: `${flag} 좌표를 읽지 못했습니다: ${v}` };
    else p.points.push(v.split(',').map(Number));
  }
  // wait --text 는 앱 글에 그 글자가 있는지 알려 준다. 어느 앱인지 적지 않으면 막힌 앱을 떠볼 수 있다.
  if (cmd === 'wait' && text && !p.apps.length) return { refuse: 'wait --text 는 --app 으로 앱을 적어야 합니다' };
  if (x !== null || y !== null) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return { refuse: '--x · --y 좌표를 읽지 못했습니다' };
    p.points.push([x, y]);
  }
  for (const a of rest) for (const m of a.matchAll(REF)) p.snaps.push(m[1]);
  // 기다리기(-w)는 어느 앱을 기다리는지 적힌 때만 받는다. 명령과 상관없이 — 기다리는 동안 맨 앞 앱이 막힌 앱으로 바뀌면 그 앱 글을 떠볼 수 있다.
  if (waitFor && !p.apps.length && !p.windows.length && !p.snaps.length) return { refuse: '-w · --wait-for 로 기다릴 때는 --app 이나 ref 로 대상을 적어야 합니다' };
  const named = p.apps.length + p.windows.length + p.snaps.length + p.points.length;
  if (!named && !NO_TARGET.has(cmd)) {
    if (!READ_FRONT.has(cmd)) return { refuse: `${cmd} 는 대상을 적어야 합니다(--app 또는 snapshot 의 ref)` };
    p.frontmost = true;
  }
  return p;
}
