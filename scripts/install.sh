#!/bin/sh
# 중계기를 로그인할 때 자동으로 켜지게(launchd) 하고, 크롬 · 브레이브에 다리를, Claude Code · Codex 에 MCP 입구를 등록한다.
# 다시 돌려도 된다(있던 등록을 지우고 새로 한다). 열쇠 · 네트워크 포트는 없다.
set -eu
DIR=$(cd "$(dirname "$0")/.." && pwd)
NODE=$(command -v node)
HOME_DIR="$HOME/.gary-browser"
LABEL=com.gary.browser
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
EXT_ID=$(sed -n "s/^export const EXT_ID = '\([a-p]*\)';.*/\1/p" "$DIR/lib.mjs")
[ -n "$EXT_ID" ] || { echo "lib.mjs 에서 EXT_ID 를 읽지 못했습니다" >&2; exit 1; }

cd "$DIR" && npm ci --omit=dev --no-audit --no-fund >/dev/null
mkdir -p "$HOME_DIR" "$HOME/Library/LaunchAgents" && chmod 700 "$HOME_DIR"

# 등록 파일 셋(launchd plist · 다리 실행 파일 · 브라우저 다리 등록)은 경로에 어떤 글자가 있어도 깨지지 않게 파이썬 직렬화기로 쓴다.
python3 -I - "$PLIST" "$HOME_DIR" "$NODE" "$DIR" "$LABEL" "$EXT_ID" "$HOME/Library/Application Support" <<'PY'
import json, os, plistlib, shlex, sys
plist, home, node, repo, label, ext_id, support = sys.argv[1:8]
with open(plist, 'wb') as f:
    plistlib.dump({'Label': label, 'ProgramArguments': [node, f'{repo}/server.mjs'], 'RunAtLoad': True, 'KeepAlive': True,
                   'StandardOutPath': f'{home}/server.log', 'StandardErrorPath': f'{home}/server.log'}, f)
# 크롬은 PATH 없이 다리를 띄우므로 node 절대 경로를 박은 실행 파일을 둔다.
bridge = f'{home}/bridge'
with open(bridge, 'w') as f:
    f.write(f'#!/bin/sh\nexec {shlex.quote(node)} {shlex.quote(repo + "/bridge.mjs")}\n')
os.chmod(bridge, 0o700)
for b in ('Google/Chrome', 'BraveSoftware/Brave-Browser'):
    d = f'{support}/{b}'
    if not os.path.isdir(d):
        continue
    os.makedirs(f'{d}/NativeMessagingHosts', exist_ok=True)
    with open(f'{d}/NativeMessagingHosts/{label}.json', 'w') as f:
        json.dump({'name': label, 'description': 'gary-browser 다리', 'path': bridge, 'type': 'stdio',
                   'allowed_origins': [f'chrome-extension://{ext_id}/']}, f, ensure_ascii=False, indent=2)
    print(f'다리 등록: {b}')
PY

launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
# bootout 은 바로 끝나지 않는다. 다 내려가기 전에 bootstrap 하면 「5: Input/output error」.
i=0; while launchctl print "gui/$(id -u)/$LABEL" >/dev/null 2>&1 && [ $i -lt 50 ]; do sleep 0.1; i=$((i+1)); done
launchctl bootstrap "gui/$(id -u)" "$PLIST"

if command -v claude >/dev/null; then
  claude mcp remove --scope user gary-browser >/dev/null 2>&1 || true
  claude mcp add --scope user gary-browser -- "$NODE" "$DIR/mcp.mjs" >/dev/null
  echo "Claude Code 등록함"
fi
# Codex 는 자기 명령으로 등록한다(설정 파일을 직접 고치지 않는다).
if command -v codex >/dev/null; then
  codex mcp remove gary-browser >/dev/null 2>&1 || true
  codex mcp add gary-browser -- "$NODE" "$DIR/mcp.mjs" >/dev/null
  echo "Codex 등록함"
fi

echo "중계기 입구: $HOME_DIR/mcp.sock · $HOME_DIR/ext.sock (기록 $HOME_DIR)"
echo "확장: 크롬 · 브레이브에서 chrome://extensions → 개발자 모드 → 「압축해제된 확장 프로그램 로드」 → $DIR/extension"
