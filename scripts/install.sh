#!/bin/sh
# 중계기를 로그인할 때 자동으로 켜지게(launchd) 하고, Claude Code · Codex 에 MCP 로 등록한다.
# 다시 돌려도 된다(있던 등록을 지우고 새로 한다).
set -eu
DIR=$(cd "$(dirname "$0")/.." && pwd)
NODE=$(command -v node)
PORT=${GARY_BROWSER_PORT:-17357}
HOME_DIR="$HOME/.gary-browser"
LABEL=com.gary.browser
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
URL="http://127.0.0.1:$PORT/mcp"

cd "$DIR" && npm ci --omit=dev --no-audit --no-fund >/dev/null
mkdir -p "$HOME_DIR" && chmod 700 "$HOME_DIR"

cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>$NODE</string><string>$DIR/server.mjs</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$HOME_DIR/server.log</string>
  <key>StandardErrorPath</key><string>$HOME_DIR/server.log</string>
</dict></plist>
EOF
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"

# 중계기가 열쇠 파일을 만들 때까지 기다린다.
i=0; while [ ! -s "$HOME_DIR/token" ] && [ $i -lt 50 ]; do sleep 0.1; i=$((i+1)); done
TOKEN=$(cat "$HOME_DIR/token")

if command -v claude >/dev/null; then
  claude mcp remove --scope user gary-browser >/dev/null 2>&1 || true
  claude mcp add --scope user --transport http gary-browser "$URL" --header "Authorization: Bearer $TOKEN" >/dev/null
  echo "Claude Code 등록함"
fi

CODEX_CFG="$HOME/.codex/config.toml"
if [ -f "$CODEX_CFG" ]; then
  python3 -I - "$CODEX_CFG" "$URL" "$TOKEN" <<'PY'
import re, sys
path, url, token = sys.argv[1:4]
text = open(path, encoding='utf-8').read()
text = re.sub(r'\n\[mcp_servers\.gary-browser\][^\[]*', '\n', text)
text = text.rstrip('\n') + f'\n\n[mcp_servers.gary-browser]\nurl = "{url}"\nhttp_headers = {{ Authorization = "Bearer {token}" }}\n'
open(path, 'w', encoding='utf-8').write(text)
PY
  echo "Codex 등록함"
fi

echo "중계기: $URL (기록 $HOME_DIR)"
echo "확장: 크롬 · 브레이브에서 chrome://extensions → 개발자 모드 → 「압축해제된 확장 프로그램 로드」 → $DIR/extension"
