# gary-browser

Claude Code · Codex 같은 AI 에이전트가 **내 브라우저와 맥 앱을 이름으로 골라 직접 쓰게** 잇는 로컬 중계기.
Handlus 와 같은 원리(에이전트 → 중계 → 브라우저 확장 · 컴퓨터)지만, 중계기가 **내 맥 안에서만** 돌고 네트워크 포트를 열지 않는다. 열쇠도 없다.
계정 · 결제 · 외부 서버 · 휴대폰 원격은 없다.

```
에이전트 ─(mcp.mjs)─▶ mcp.sock ─▶ 중계기 ◀─ ext.sock ◀─ 다리(bridge.mjs) ◀─크롬 네이티브 메시지─ 확장(디버거로 조작)
                                  └─ agent-desktop ─▶ 맥 앱
```

`mcp.sock` · `ext.sock` 은 `~/.gary-browser`(내 계정만 열 수 있는 폴더) 안의 소켓 파일이다. 다리는 크롬이 이 확장을 위해서만 띄운다.

## 설치

1. 중계기 켜기 + 에이전트 등록 (다시 돌려도 됨)

   ```bash
   ./scripts/install.sh
   ```

   - 로그인할 때 자동으로 켜진다(launchd `com.gary.browser`).
   - 크롬 · 브레이브에 다리(`NativeMessagingHosts/com.gary.browser.json`)를 등록한다.
   - Claude Code(user 범위)와 Codex(`~/.codex/config.toml`)에 `gary-browser`(`node mcp.mjs`)로 등록한다.

2. 브라우저마다 확장 넣기 — 크롬 · 브레이브

   `chrome://extensions` → 개발자 모드 켜기 → 「압축해제된 확장 프로그램 로드」 → `extension` 폴더.
   팝업에서 이름을 정한다(예: 「스테이징 크롬」, 「개인 브레이브」). 크롬 프로필마다 따로 넣으면 프로필마다 이름을 붙일 수 있다.
   확장 코드를 고친 뒤에는 같은 화면에서 새로고침(↻)을 누른다.

3. 맥 앱까지 쓰려면 `agent-desktop` 이 손쉬운 사용 · 화면 기록 권한을 가져야 한다(`agent-desktop permissions` 로 확인).

## 도구

| 도구 | 하는 일 |
|:--|:--|
| `list_browsers` | 연결된 브라우저 이름 · 맥 앱 가능 여부 |
| `tabs` · `open` · `close` | 탭 목록 · 열기(「AI」 묶음에 뒤로) · 닫기 |
| `read` · `snapshot` | 페이지 글 · 누를 수 있는 요소 목록(ref) |
| `click` · `type` · `key` · `scroll` | 사람과 같은 입력 |
| `screenshot` · `eval` | 화면 사진 · 자바스크립트 실행 |
| `mac` | `agent-desktop` 명령 그대로(비밀번호 · 키체인 · 시스템 설정 앱은 막음) |
| `reload_extension` | 확장 코드를 고친 뒤 그 브라우저의 확장을 다시 불러오기 |

브라우저가 여럿 연결돼 있고 이름을 안 주면 짐작하지 않고 되묻게 한다.

에이전트 탭은 뒤에서 열려 화면을 그리지 않는다. 그래서 입력 전에 1픽셀 화면을 찍어 탭을 깨우고, 글자는 페이지 안 입력(`execCommand`)으로, 스크롤은 위치를 직접 옮긴다(2026-12-07 실측: 디버거 글자 입력은 버려지고 휠은 멈춘다).

## 보안

- 네트워크 포트를 열지 않는다. 입구는 `~/.gary-browser`(700) 안의 소켓 파일 둘(700)뿐이라 웹페이지 · 다른 맥 계정 · 격리된 앱은 닿지 못한다.
- 다리는 크롬이 띄운다. 크롬은 등록 파일의 `allowed_origins` 에 적힌 이 확장(`piginbpdnhjhnomfikamojjppcjhabol`)에만 다리를 열어 준다. 다른 확장 · 웹페이지는 다리를 열 수 없다. `manifest.json` 의 `key` 를 바꾸면 `lib.mjs` 의 `EXT_ID` 도 바꾸고 설치 스크립트를 다시 돌린다.
- 중계기가 꺼져 있어도 확장은 어떤 포트에도 붙지 않는다. 다른 프로그램이 가로챌 자리가 없다.
- 같은 맥 계정으로 도는 프로그램은 막지 못한다. 그런 프로그램은 원래 브라우저 프로필 · 파일에도 닿으므로 이 도구가 지키는 경계 밖이다.
- 활동 기록(`~/.gary-browser/activity.jsonl`)에는 도구 이름 · 대상 · 성공 여부 · 시각만 남는다. 입력한 글자나 주소는 남기지 않는다.
- 에이전트는 그 브라우저에 로그인된 모든 계정으로 움직인다. 중요한 계정이 로그인된 프로필은 붙이지 않거나 연결을 끊어 둔다(팝업 「연결 끊기」).

## 시험

```bash
npm test
```

## 지우기

```bash
launchctl bootout gui/$(id -u)/com.gary.browser; rm ~/Library/LaunchAgents/com.gary.browser.plist
rm ~/Library/Application\ Support/{Google/Chrome,BraveSoftware/Brave-Browser}/NativeMessagingHosts/com.gary.browser.json
claude mcp remove --scope user gary-browser
```

Codex 는 `~/.codex/config.toml` 의 `[mcp_servers.gary-browser]` 절을 지운다.
