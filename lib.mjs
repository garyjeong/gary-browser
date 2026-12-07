// 중계기의 순수 판단 함수. 네트워크·파일을 만지지 않아 test.mjs 에서 그대로 시험한다.
import crypto from 'node:crypto';

export const PORT = Number(process.env.GARY_BROWSER_PORT || 17357);
// extension/manifest.json 의 "key" 로 고정된 확장 ID. 키를 바꾸면 이 값도 바꾼다.
export const EXT_ID = 'piginbpdnhjhnomfikamojjppcjhabol';

const hostOk = (host) => host === `127.0.0.1:${PORT}` || host === `localhost:${PORT}`;

// MCP 요청: 웹페이지(Origin 이 붙는 요청)와 다른 Host(DNS 리바인딩)는 거부하고, 열쇠가 맞아야 통과.
export function httpAllowed(headers, token) {
  if (!hostOk(headers.host)) return { ok: false, why: 'host' };
  if (headers.origin) return { ok: false, why: 'origin' };
  const got = Buffer.from(String(headers.authorization || ''));
  const want = Buffer.from(`Bearer ${token}`);
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return { ok: false, why: 'token' };
  return { ok: true };
}

// 확장 연결: 웹페이지는 Origin 을 속일 수 없으므로 우리 확장 ID 출처만 받는다.
export function wsAllowed(headers) {
  return hostOk(headers.host) && headers.origin === `chrome-extension://${EXT_ID}`;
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

// ponytail: 인자 문자열 검사라 pid·창 번호로 고르면 못 막는다. 필요해지면 agent-desktop list-apps 로 대상 앱 이름을 풀어 대조.
const MAC_BLOCK = ['keychain', '키체인', 'passwords', '암호', 'system settings', 'system preferences', '시스템 설정', '1password', 'bitwarden', 'lastpass', 'dashlane'];
export function macBlocked(args) {
  const all = args.join(' ').toLowerCase();
  return MAC_BLOCK.find((w) => all.includes(w)) || null;
}
