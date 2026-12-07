// node --test : 크롬 메시지 틀 · 브라우저 고르기 · 막힌 앱
import test from 'node:test';
import assert from 'node:assert/strict';
import { frame, unframe, pickBrowser, blockedApp, readOnlyApp, macPlan } from './lib.mjs';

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

test('맥 앱: 이름 · 번들 ID · 한국어 이름으로 막고, 다른 앱은 통과', () => {
  assert.equal(blockedApp('Keychain Access'), 'keychain');
  assert.equal(blockedApp('com.apple.systempreferences'), 'systempreferences');
  assert.equal(blockedApp('System Settings'), 'systemsettings');
  assert.equal(blockedApp('시스템 설정'), '시스템설정');
  assert.equal(blockedApp('com.apple.Passwords'), 'passwords');
  assert.equal(blockedApp('com.agilebits.onepassword7'), 'onepassword');
  assert.equal(blockedApp('Calculator', 'com.apple.calculator'), null);
  assert.equal(readOnlyApp('Terminal', 'com.apple.Terminal'), 'terminal');
  assert.equal(readOnlyApp('com.anthropic.claudefordesktop'), 'claude');
  assert.equal(readOnlyApp('계산기', 'com.apple.calculator'), null);
});

test('맥 앱: 대상 고르는 길을 빠짐없이 꺼낸다', () => {
  assert.deepEqual(macPlan(['snapshot', '--app', 'Notes', '-i']).apps, ['Notes']);
  assert.deepEqual(macPlan(['snapshot', '--app=Notes']).apps, ['Notes']);
  assert.deepEqual(macPlan(['launch', 'com.apple.systempreferences', '--activate']).apps, ['com.apple.systempreferences']);
  assert.deepEqual(macPlan(['click', '@s8f3k2p9:e12']).snaps, ['s8f3k2p9']);
  assert.deepEqual(macPlan(['snapshot', '--root', '@abc:e3']).snaps, ['abc']);
  assert.deepEqual(macPlan(['press', 'cmd+c', '--window-id', 'w-12']).windows, ['w-12']);
  assert.deepEqual(macPlan(['mouse-click', '--headed', '--xy=-100,50']).points, [[-100, 50]]);
  assert.match(macPlan(['press', 'cmd+q', '--app', 'Notes', '--force']).refuse, /--force/);
  assert.equal(macPlan(['snapshot', '-i']).frontmost, true); // 대상 없는 읽기 → 맨 앞 앱
  assert.match(macPlan(['press', 'return']).refuse, /대상을 적어야/); // 대상 없는 조작은 거부
  assert.equal(macPlan(['list-apps']).frontmost, false);
  assert.match(macPlan(['batch', '[]']).refuse, /batch/);
  assert.match(macPlan(['clipboard-get']).refuse, /클립보드/);
  assert.match(macPlan(['launch', 'Slack', '--cdp', '9222']).refuse, /--cdp/);
  assert.match(macPlan(['launch', 'Terminal', '--arg=-c']).refuse, /--arg/);
  assert.match(macPlan(['permissions', '--guide']).refuse, /--guide/);
  assert.match(macPlan(['screenshot', '--app', 'Finder', '/Users/x/.zshrc']).refuse, /경로/);
  assert.match(macPlan(['snapshot', '--app', 'Notes', '--trace', '/tmp/t']).refuse, /--trace/);
  assert.deepEqual(macPlan(['launch', '--timeout', '5000', 'com.apple.Passwords']).apps, ['5000', 'com.apple.Passwords']);
  assert.deepEqual(macPlan(['drag', '--headed', '--from-xy', '10,20', '--to-xy=30,40']).points, [[10, 20], [30, 40]]);
  assert.deepEqual(macPlan(['mouse-wheel', '--x', '5', '--y', '6', '--dy', '3']).points, [[5, 6]]);
  assert.match(macPlan(['mouse-click', '--headed', '--xy', 'abc']).refuse, /좌표/);
  assert.match(macPlan(['snapshot', '--surface', 'notification-center']).refuse, /알림/);
  assert.match(macPlan(['session', 'start']).refuse, /session/);
  assert.match(macPlan(['snapshot', '--app', 'Notes', '--debug']).refuse, /--debug/);
  assert.deepEqual(macPlan(['type', '@s1:e2', '암호를 입력']).apps, []); // 입력 글자는 대상이 아니다
});
