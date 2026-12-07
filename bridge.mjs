// 크롬 네이티브 메시지 다리. 크롬이 등록 파일(allowed_origins)에 적힌 gary-browser 확장에만 띄워 준다.
// 크롬 쪽(4바이트 길이 + JSON) ↔ 중계기 통로(~/.gary-browser/ext.sock, 한 줄에 JSON 하나)를 잇기만 한다.
import net from 'node:net';
import readline from 'node:readline';
import { EXT_SOCK, frame, unframe } from './lib.mjs';

const sock = net.connect(EXT_SOCK);
sock.on('error', () => process.exit(1)); // 중계기가 꺼져 있으면 끝낸다 → 확장이 잠시 뒤 다시 띄운다
sock.on('close', () => process.exit(0));

let rest = Buffer.alloc(0);
process.stdin.on('data', (chunk) => {
  const r = unframe(Buffer.concat([rest, chunk]));
  rest = r.rest;
  for (const m of r.messages) sock.write(m + '\n');
});
process.stdin.on('end', () => process.exit(0)); // 크롬이 연결을 닫음

readline.createInterface({ input: sock }).on('line', (line) => process.stdout.write(frame(line)));
