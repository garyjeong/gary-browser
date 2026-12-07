// node --test : 중계기의 문지기 판단(웹페이지 거부 · 열쇠 · 확장 출처 · 브라우저 고르기 · 막힌 앱)
import test from 'node:test';
import assert from 'node:assert/strict';
import { PORT, EXT_ID, httpAllowed, wsAllowed, pickBrowser, macBlocked } from './lib.mjs';

const host = `127.0.0.1:${PORT}`;
const good = { host, authorization: 'Bearer secret' };

test('MCP 요청: 열쇠 · Host 가 맞고 Origin 이 없을 때만 통과', () => {
  assert.equal(httpAllowed(good, 'secret').ok, true);
  assert.equal(httpAllowed({ ...good, host: `localhost:${PORT}` }, 'secret').ok, true);
  assert.equal(httpAllowed({ ...good, origin: 'https://evil.example' }, 'secret').why, 'origin');
  assert.equal(httpAllowed({ ...good, host: 'evil.example:17357' }, 'secret').why, 'host');
  assert.equal(httpAllowed({ ...good, authorization: 'Bearer wrong!' }, 'secret').why, 'token');
  assert.equal(httpAllowed({ host }, 'secret').why, 'token');
});

test('확장 연결: 우리 확장 출처만', () => {
  assert.equal(wsAllowed({ host, origin: `chrome-extension://${EXT_ID}` }), true);
  assert.equal(wsAllowed({ host, origin: 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }), false);
  assert.equal(wsAllowed({ host, origin: 'https://evil.example' }), false);
  assert.equal(wsAllowed({ host }), false);
});

test('브라우저 고르기: 여럿이면 짐작하지 않는다', () => {
  assert.match(pickBrowser([], undefined).error, /연결된 브라우저가 없습니다/);
  assert.deepEqual(pickBrowser(['크롬'], undefined), { name: '크롬' });
  assert.match(pickBrowser(['크롬', '브레이브'], undefined).error, /사용자에게 묻고/);
  assert.deepEqual(pickBrowser(['크롬', '브레이브'], '브레이브'), { name: '브레이브' });
  assert.match(pickBrowser(['크롬'], '없는 이름').error, /없습니다/);
});

test('맥 앱: 비밀번호 · 시스템 설정 앱은 막는다', () => {
  assert.equal(macBlocked(['snapshot', '--app', 'Keychain Access']), 'keychain');
  assert.equal(macBlocked(['launch', 'System Settings']), 'system settings');
  assert.equal(macBlocked(['click', '--app', '1Password', '@e3']), '1password');
  assert.equal(macBlocked(['snapshot', '--app', 'Calculator']), null);
});
