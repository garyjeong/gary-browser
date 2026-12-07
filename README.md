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
| `tabs` · `open` · `close` | 탭 목록 · 웹 주소 열기(「AI」 묶음에 뒤로) · 닫기(번호 없이는 에이전트가 연 탭만) |
| `read` · `snapshot` | 페이지 글 · 누를 수 있는 요소 목록(ref) |
| `click` · `type` · `key` · `scroll` | 사람과 같은 입력 |
| `screenshot` · `eval` | 화면 사진 · 자바스크립트 실행 |
| `mac` | `agent-desktop` 명령(막는 규칙은 아래 「보안」) |
| `reload_extension` | 확장 코드를 고친 뒤 그 브라우저의 확장을 다시 불러오기 |

브라우저가 여럿 연결돼 있고 이름을 안 주면 짐작하지 않고 되묻게 한다.

- 탭 번호를 생략하면 **그 에이전트 연결이** 마지막으로 연 탭을 쓴다(에이전트끼리 섞이지 않는다). 같은 탭 호출은 차례로 돈다.
- ref 는 `s스냅샷번호:e번호` 꼴이다. 스냅샷 번호는 탭 · 페이지 · 확장 재시작을 통틀어 한 번만 쓰므로 지난 ref 가 다른 요소를 누르지 않는다. 다른 요소가 덮고 있는 자리는 누르지 않는다.
- 에이전트 호출 중에 뜬 확인 · 경고 창은 기본으로 취소한다(`dialog: "accept"` 로 수락). 사용자가 띄운 창이 떠 있으면 건드리지 않고 바로 실패를 돌려준다.
- 중계기가 다시 켜지면 에이전트 쪽 연결은 끊기지 않고 저절로 다시 붙는다(그 사이 호출은 오류로 돌려준다).

에이전트 탭은 뒤에서 열려 화면을 그리지 않는다. 그래서 입력 전에 1픽셀 화면을 찍어 탭을 깨우고, 글자는 페이지 안 입력(`execCommand`)으로, 스크롤은 위치를 직접 옮긴다(2026-12-07 실측: 디버거 글자 입력은 버려지고 휠은 멈춘다).

## 보안

- 네트워크 포트를 열지 않는다. 입구는 `~/.gary-browser`(700) 안의 소켓 파일 둘(700)뿐이라 웹페이지 · 다른 맥 계정 · 격리된 앱은 닿지 못한다.
- 다리는 크롬이 띄운다. 크롬은 등록 파일의 `allowed_origins` 에 적힌 이 확장(`piginbpdnhjhnomfikamojjppcjhabol`)에만 다리를 열어 준다. 다른 확장 · 웹페이지는 다리를 열 수 없다. `manifest.json` 의 `key` 를 바꾸면 `lib.mjs` 의 `EXT_ID` 도 바꾸고 설치 스크립트를 다시 돌린다.
- 중계기가 꺼져 있어도 확장은 어떤 포트에도 붙지 않는다. 다른 프로그램이 가로챌 자리가 없다.
- `mac` 은 인자 글자가 아니라 **실제로 손댈 앱**을 실행 직전에 풀어 판단한다(`--app` 이름 · 번들 ID, `--window-id`, ref 를 찍은 스냅샷의 앱, 좌표를 덮는 창, 대상이 없으면 맨 앞 앱).
  - 막는 앱: 키체인 · 암호 · 시스템 설정 · 비밀번호 관리자 · 인증 창 · 알림 센터. 읽기만 허용: 터미널 · 스크립트 · 단축어 · 편집기 · Claude · Codex(글자를 치면 임의 명령이 돌거나 에이전트가 스스로 승인할 수 있어서).
  - `--app` 은 실행 중인 앱의 이름 · 번들 ID 로 풀려야 한다(`launch` 만 예외). ref 는 이 중계기로 찍은 스냅샷의 것만 받고, 그 앱의 이름 · 번들 ID 전부로 다시 판단한다. 대상 없이 부를 수 있는 조작은 맨 앞 앱 `snapshot` 뿐이고, 창 밖 좌표는 거부한다.
  - 명령 · 플래그는 agent-desktop 1.0.2 에서 검토한 것만 받는다. 첫 칸은 명령 이름이어야 하고(앞에 전역 플래그를 두는 길을 막음), 모르는 · 숨은 플래그는 거부한다. agent-desktop 판이 바뀌면 규칙을 다시 볼 때까지 `mac` 은 아무것도 실행하지 않는다.
  - ref 는 agent-desktop 이 읽는 자리(ref 를 받는 명령의 첫 칸, `--root` · `--from` · `--to` · `--element`)에서만 받는다. 다른 글자 값 안의 ref 꼴은 거부한다.
  - 통째로 막음: `batch` · 클립보드 읽기 · 붙여넣기 단축키 · 알림 읽기 · 지우기 · `session` · `trace`, 파일을 쓰거나 읽는 플래그, 프로그램을 인자 · 포트와 함께 띄우는 플래그, 제목 일부로 창 고르기(`--title`). `wait --text` 는 `--app` 을, `-w`(기다리기)는 어느 명령이든 `--app` 이나 ref 로 대상을 적어야 한다.
  - 남는 틈: 메뉴 · 오른쪽 단추의 「붙여넣기」를 누르면 클립보드 내용이 화면에 들어간다. 맨 앞 앱이 검사와 실행 사이에 바뀌면 결과에 적힌 앱을 다시 찾아 대조한다.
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
