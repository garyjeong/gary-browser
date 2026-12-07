// node --test : 크롬 메시지 틀 · 브라우저 고르기 · 막힌 앱
import test from 'node:test';
import assert from 'node:assert/strict';
import { frame, unframe, pickBrowser, tabFor, blockedApp, readOnlyApp, macPlan } from './lib.mjs';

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

test('탭 채우기: 마지막 탭은 연결마다, 번호 없는 close 는 자기가 연 탭만', () => {
  assert.deepEqual(tabFor('read', 7, 3, new Set([3])), {}); // 번호를 적으면 그대로
  assert.deepEqual(tabFor('open', undefined, 3, new Set()), {}); // 새 탭
  assert.deepEqual(tabFor('tabs', undefined, undefined, undefined), {});
  assert.deepEqual(tabFor('click', undefined, 3, new Set()), { tabId: 3 });
  assert.match(tabFor('read', undefined, undefined, undefined).error, /탭 번호가 없습니다/);
  assert.deepEqual(tabFor('close', undefined, 3, new Set([3])), { tabId: 3 });
  assert.match(tabFor('close', undefined, 3, new Set([5])).error, /tabId 를 적으세요/); // 사용자 탭을 open 으로 바꾼 경우
});

test('맥 앱: 이름 · 번들 ID · 한국어 이름으로 막고, 다른 앱은 통과', () => {
  assert.equal(blockedApp('Keychain Access'), 'keychain');
  assert.equal(blockedApp('com.apple.systempreferences'), 'systempreferences');
  assert.equal(blockedApp('System Settings'), 'systemsettings');
  assert.equal(blockedApp('시스템 설정'), '시스템설정');
  assert.equal(blockedApp('com.apple.Passwords'), 'passwords');
  assert.equal(blockedApp('com.agilebits.onepassword7'), 'onepassword');
  assert.equal(blockedApp('Calculator', 'com.apple.calculator'), null);
  assert.equal(blockedApp('알림 센터'), '알림센터');
  assert.equal(blockedApp('com.apple.notificationcenterui'), 'notificationcenter');
  assert.equal(blockedApp('시스템 설정'.normalize('NFD')), '시스템설정'); // 자모로 풀린 이름
  assert.equal(readOnlyApp('Code', 'com.microsoft.VSCode'), 'vscode'); // 이름에는 없고 번들 ID 에만 있다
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
  assert.deepEqual(macPlan(['launch', '--timeout', '5000', 'com.apple.Passwords']).apps, ['5000', 'com.apple.Passwords']); // 값 칸도 넓게 대조
  assert.deepEqual(macPlan(['close-app', '--wait-timeout=com.apple.Passwords', 'Notes']).apps, ['com.apple.Passwords', 'Notes']);
  assert.deepEqual(macPlan(['drag', '--headed', '--from-xy', '10,20', '--to-xy=30,40']).points, [[10, 20], [30, 40]]);
  assert.deepEqual(macPlan(['mouse-wheel', '--x', '5', '--y', '6', '--dy', '3']).points, [[5, 6]]);
  assert.match(macPlan(['mouse-click', '--headed', '--xy', 'abc']).refuse, /좌표/);
  assert.match(macPlan(['snapshot', '--surface', 'notification-center']).refuse, /알림/);
  assert.match(macPlan(['session', 'start']).refuse, /session/);
  assert.match(macPlan(['snapshot', '--app', 'Notes', '--debug']).refuse, /--debug/);
  assert.deepEqual(macPlan(['type', '@s1:e2', '암호를 입력']).apps, []); // 입력 글자는 대상이 아니다
});

test('맥 앱: 검토하지 않은 플래그 · 빈 대상 값 · 알림 · 붙여넣기는 거부', () => {
  assert.match(macPlan(['snapshot', '--app', 'Notes', '--pid', '1']).refuse, /--pid/); // 모르는 · 숨은 플래그
  assert.match(macPlan(['focus-window', '--app', 'Notes', '--title', 'Passwords']).refuse, /--title/);
  assert.match(macPlan(['snapshot', '-ia']).refuse, /-ia/); // 짧은 플래그 묶음
  assert.match(macPlan(['clipboard-set', '--image', '/tmp/x.png']).refuse, /--image/);
  assert.match(macPlan(['snapshot', '-v', '--app', 'Notes']).refuse, /-v/);
  assert.match(macPlan(['click', '--', '@s1:e2']).refuse, /--/);
  assert.match(macPlan(['snapshot', '--app']).refuse, /값이 없습니다/);
  assert.match(macPlan(['snapshot', '--app', '--window-id', 'w-1']).refuse, /값이 없습니다/);
  assert.match(macPlan(['snapshot', '--app', 'Notes', '--surface', 'Notification-Center']).refuse, /알림/);
  assert.match(macPlan(['open-system-surface', '--surface=action-center']).refuse, /알림/);
  assert.equal(macPlan(['open-system-surface', '--surface', 'spotlight']).refuse, undefined);
  assert.match(macPlan(['wait', '--text', '123456']).refuse, /--app/); // 어느 앱인지 모르는 글자 떠보기
  assert.deepEqual(macPlan(['wait', '--text', '123456', '--app', 'Notes']).apps, ['Notes']);
  assert.equal(macPlan(['wait', '500']).refuse, undefined);
  assert.match(macPlan(['press', 'Cmd+Shift+V', '--app', 'Notes']).refuse, /붙여넣기/);
  assert.match(macPlan(['press', '--app=Notes', 'command + v']).refuse, /붙여넣기/);
  assert.equal(macPlan(['press', 'cmd+c', '--app', 'Notes']).refuse, undefined);
  assert.match(macPlan(['press', 'win+v', '--app', 'Notes']).refuse, /붙여넣기/); // agent-desktop 이 받는 다른 수식키 이름
  assert.match(macPlan(['press', 'control+v', '--app', 'Notes']).refuse, /붙여넣기/);
  assert.equal(macPlan(['press', 'shift+v', '--app', 'Notes']).refuse, undefined); // 대문자 V 입력
  assert.equal(macPlan(['press', 'v', '--app', 'Notes']).refuse, undefined);
  assert.match(macPlan(['press', 'cmd-v', '--app', 'Notes']).refuse, /붙여넣기/); // 다른 구분자도 넓게
  assert.match(macPlan(['press', 'cmd v', '--app', 'Notes']).refuse, /붙여넣기/);
  assert.equal(macPlan(['press', 'cmd+-', '--app', 'Notes']).refuse, undefined); // 축소 단축키
  assert.match(macPlan(['snapshot', '-w', 'statictext:123456']).refuse, /--app/); // 맨 앞 앱에서 기다리며 떠보기
  assert.match(macPlan(['wait', '500', '-w', 'button:OK']).refuse, /--app/); // 명령과 상관없이
  assert.match(macPlan(['mouse-click', '--headed', '--xy', '10,20', '--wait-for-gone=button:OK']).refuse, /--app/);
  assert.equal(macPlan(['snapshot', '--app', 'Notes', '--wait-for=statictext:1']).refuse, undefined);
  assert.equal(macPlan(['click', '@s1:e2', '-w', 'button:OK']).refuse, undefined);
  assert.deepEqual(macPlan(['click', '@../x:e1']).snaps, ['../x']); // ref 는 넓게 잡는다(서버가 모르는 스냅샷이라 거부)
  assert.deepEqual(macPlan(['get', '@S2IQX:e1']).snaps, ['S2IQX']);
  assert.deepEqual(macPlan(['mouse-wheel', '--headed', '--x', '5', '--y', '6', '--dy', '-3']).points, [[5, 6]]); // 음수 값은 플래그가 아니다
  assert.deepEqual(macPlan(['move-window', '--app', 'Notes', '--x', '-100', '--y', '50']).points, []); // 창 위치는 좌표 대상이 아니다
});

test('맥 앱: 명령 이름과 ref 는 agent-desktop 이 읽는 자리에서만 센다', () => {
  // 첫 칸에 전역 플래그를 두면 agent-desktop 은 다음 낱말을 명령으로 읽는다 → 막은 명령 · 플래그를 비켜 가지 못하게
  assert.match(macPlan(['--headed', 'list-notifications', '--app', 'Messages']).refuse, /첫 칸/);
  assert.match(macPlan(['--trace', '/tmp/t.jsonl', 'snapshot', '--app', 'Notes']).refuse, /첫 칸/);
  assert.match(macPlan(['constructor']).refuse, /첫 칸/);
  // 글자 값 안의 ref 꼴로 대상이 있는 척하지 못하게
  assert.match(macPlan(['snapshot', '-w', 'statictext:@s1:e2']).refuse, /ref 는 명령 첫 칸/);
  assert.match(macPlan(['find', '--app', 'Notes', '--text', '@s1:e2', '-w', 'button:OK']).refuse, /ref 는 명령 첫 칸/);
  assert.match(macPlan(['type', '@s1:e2', '보낼 글 @s9:e1']).refuse, /ref 는 명령 첫 칸/);
  assert.match(macPlan(['press', '@s1:e2']).refuse, /ref 는 명령 첫 칸/); // ref 를 받지 않는 명령
  assert.match(macPlan(['snapshot', '--root', 'abc']).refuse, /ref 만/);
  // ref 를 받는 자리
  assert.deepEqual(macPlan(['drag', '--headed', '--from', '@s1:e2', '--to=@s3:e4']).snaps, ['s1', 's3']);
  assert.deepEqual(macPlan(['wait', '--count', '2', '--element', '@s1:e2']).snaps, ['s1']); // wait 의 --count 는 값을 받는다
  assert.deepEqual(macPlan(['find', '--count', '--app', 'Notes']).apps, ['Notes']); // find 의 --count 는 값이 없다
  assert.equal(macPlan(['snapshot', '--root', '@s1:e2', '-w', 'button:OK']).refuse, undefined);
});
