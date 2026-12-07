#!/bin/sh
# 중계기를 로그인할 때 자동으로 켜지게(launchd) 하고, 크롬 · 브레이브에 다리를, Claude Code · Codex 에 MCP 입구를 등록한다.
# 다시 돌려도 된다(있던 등록을 지우고 새로 한다). 열쇠 · 네트워크 포트는 없다.
set -eu
DIR=$(cd "$(dirname "$0")/.." && pwd)
NODE=$(command -v node)
HOME_DIR="$HOME/.gary-browser"
LABEL=com.gary.browser
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"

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
# bootout 은 바로 끝나지 않는다. 다 내려가기 전에 bootstrap 하면 「5: Input/output error」.
i=0; while launchctl print "gui/$(id -u)/$LABEL" >/dev/null 2>&1 && [ $i -lt 50 ]; do sleep 0.1; i=$((i+1)); done
launchctl bootstrap "gui/$(id -u)" "$PLIST"

# 크롬 다리: 크롬은 PATH 없이 띄우므로 node 절대 경로를 박은 실행 파일을 둔다.
cat > "$HOME_DIR/bridge" <<EOF
#!/bin/sh
exec "$NODE" "$DIR/bridge.mjs"
EOF
chmod 700 "$HOME_DIR/bridge"
EXT_ID=$("$NODE" -e "import('$DIR/lib.mjs').then((m) => console.log(m.EXT_ID))")
for B in "Google/Chrome" "BraveSoftware/Brave-Browser"; do
  D="$HOME/Library/Application Support/$B"
  [ -d "$D" ] || continue
  mkdir -p "$D/NativeMessagingHosts"
  cat > "$D/NativeMessagingHosts/$LABEL.json" <<EOF
{
  "name": "$LABEL",
  "description": "gary-browser 다리",
  "path": "$HOME_DIR/bridge",
  "type": "stdio",
  "allowed_origins": ["chrome-extension://$EXT_ID/"]
}
EOF
  echo "다리 등록: $B"
done

if command -v claude >/dev/null; then
  claude mcp remove --scope user gary-browser >/dev/null 2>&1 || true
  claude mcp add --scope user gary-browser -- "$NODE" "$DIR/mcp.mjs" >/dev/null
  echo "Claude Code 등록함"
fi

CODEX_CFG="$HOME/.codex/config.toml"
if [ -f "$CODEX_CFG" ]; then
  python3 -I - "$CODEX_CFG" "$NODE" "$DIR/mcp.mjs" <<'PY'
import sys
path, node, entry = sys.argv[1:4]
keep, skip = [], False
for line in open(path, encoding='utf-8').read().split('\n'):
    if line.startswith('['):  # 표 머리가 나오면 gary-browser 표인지 다시 판단
        skip = line.strip().startswith('[mcp_servers.gary-browser')
    if not skip:
        keep.append(line)
text = '\n'.join(keep).rstrip('\n')
text += f'\n\n[mcp_servers.gary-browser]\ncommand = "{node}"\nargs = ["{entry}"]\n'
open(path, 'w', encoding='utf-8').write(text)
PY
  echo "Codex 등록함"
fi

echo "중계기 입구: $HOME_DIR/mcp.sock · $HOME_DIR/ext.sock (기록 $HOME_DIR)"
echo "확장: 크롬 · 브레이브에서 chrome://extensions → 개발자 모드 → 「압축해제된 확장 프로그램 로드」 → $DIR/extension"
