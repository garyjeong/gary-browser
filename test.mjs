// node --test : 크롬 메시지 틀 · 브라우저 고르기 · 막힌 앱
import test from 'node:test';
import assert from 'node:assert/strict';
import { frame, unframe, pickBrowser, macBlocked } from './lib.mjs';

test('크롬 메시지 틀: 나뉘어 와도, 붙어 와도 메시지 단위로 꺼낸다', () => {
  const a = frame(JSON.stringify({ type: 'hello', name: '크롬' }));
  const b = frame(JSON.stringify({ id: 1, ok: true, result: 'x'.repeat(70_000) }));
  const all = Buffer.concat([a, b]);
  const first = unframe(all.subarray(0, a.length + 10)); // 둘째는 덜 옴
  assert.deepEqual(first.messages.map((m) => JSON.parse(m).type), ['hello']);
  assert.equal(first.rest.length, 10);
  const second = unframe(Buffer.concat([first.rest, all.subarray(a.length + 10)]));
  assert.equal(JSON.parse(second.messages[0]).result.length, 70_000);
  assert.equal(second.rest.length, 0);
  assert.deepEqual(unframe(all.subarray(0, 3)).messages, []); // 길이 머리도 덜 옴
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
