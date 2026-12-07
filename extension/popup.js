const $ = (id) => document.getElementById(id);
const LABEL = { connected: (s) => `연결됨 · 「${s.name}」`, connecting: () => '연결하는 중', closed: (s) => s.message || '중계기에 닿지 않음 · 잠시 뒤 다시 시도', error: (s) => s.message, paused: () => '끊어 둠' };

async function render() {
  const { name = '', paused } = await chrome.storage.local.get(['name', 'paused']);
  const { status = { state: 'closed' }, recent = [] } = await chrome.storage.session.get(['status', 'recent']);
  if (document.activeElement !== $('name')) $('name').value = name;
  const state = paused ? 'paused' : status.state;
  $('status').className = state;
  $('status').textContent = (LABEL[state] || LABEL.closed)(status);
  $('toggle').textContent = paused ? '다시 연결' : '연결 끊기';
  $('recent').replaceChildren(...(recent.length ? recent : [{ line: '아직 없음' }]).map((r) => {
    const li = document.createElement('li');
    li.textContent = r.t ? `${new Date(r.t).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })} · ${r.line}` : r.line;
    return li;
  }));
}

$('save').onclick = () => chrome.storage.local.set({ name: $('name').value.trim() });
$('name').onkeydown = (e) => e.key === 'Enter' && $('save').click();
$('toggle').onclick = async () => {
  const { paused } = await chrome.storage.local.get('paused');
  await chrome.storage.local.set({ paused: !paused });
};
chrome.storage.onChanged.addListener(render);
render();
