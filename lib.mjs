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

// ponytail: 인자 문자열 검사라 pid·창 번호로 고르면 못 막는다. 필요해지면 agent-desktop list-apps 로 대상 앱 이름을 풀어 대조.
const MAC_BLOCK = ['keychain', '키체인', 'passwords', '암호', 'system settings', 'system preferences', '시스템 설정', '1password', 'bitwarden', 'lastpass', 'dashlane'];
export function macBlocked(args) {
  const all = args.join(' ').toLowerCase();
  return MAC_BLOCK.find((w) => all.includes(w)) || null;
}
