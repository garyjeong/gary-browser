// 에이전트(Claude Code · Codex)가 띄우는 MCP 입구(표준입출력). 중계기 통로(~/.gary-browser/mcp.sock)로 그대로 잇는다.
import net from 'node:net';
import { MCP_SOCK } from './lib.mjs';

const sock = net.connect(MCP_SOCK);
sock.on('error', (e) => {
  process.stderr.write(`gary-browser 중계기에 닿지 않습니다(${e.code}). 켜기: launchctl kickstart gui/$(id -u)/com.gary.browser\n`);
  process.exit(1);
});
sock.on('close', () => process.exit(0));
process.stdin.pipe(sock).pipe(process.stdout);
