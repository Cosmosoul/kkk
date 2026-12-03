#!/usr/bin/env node
// 《照见》零依赖服务器
// 1) 静态文件（game/ 目录）
// 2) WebSocket 房间中继：4 位数字房间码，双方消息互转
// 不写数据库、不落盘、不记录任何照片——房间只在内存里活 30 分钟。
//
// 用法： node server.js [端口]
//   node server.js 8080   →  http://localhost:8080
// 手机同局域网访问： http://<你的内网IP>:8080

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.argv[2]) || 8080;
const ROOM_TTL = 30 * 60 * 1000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml', '.webp': 'image/webp', '.ico': 'image/x-icon',
};

/* ---------------- 静态文件 ---------------- */
const server = http.createServer((req, res) => {
  let urlPath;
  try { urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname); }
  catch { res.writeHead(400); return res.end('bad url'); }

  if (urlPath === '/' || urlPath === '') urlPath = '/index.html';
  const filePath = path.join(ROOT, path.normalize(urlPath).replace(/^(\.\.[/\\])+/, ''));

  if (!filePath.startsWith(ROOT)) { res.writeHead(403); return res.end('forbidden'); }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('404 · 这里什么都没有');
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  });
});

/* ---------------- 极简 WebSocket 服务端 ---------------- */
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function wsAccept(key) {
  return crypto.createHash('sha1').update(key + GUID).digest('base64');
}

function encodeFrame(str) {
  const payload = Buffer.from(str, 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  header[0] = 0x81; // FIN + text
  return Buffer.concat([header, payload]);
}

function decodeFrames(state, chunk) {
  state.buf = Buffer.concat([state.buf, chunk]);
  const out = [];
  for (;;) {
    const b = state.buf;
    if (b.length < 2) break;
    const opcode = b[0] & 0x0f;
    const masked = (b[1] & 0x80) !== 0;
    let len = b[1] & 0x7f;
    let off = 2;
    if (len === 126) { if (b.length < 4) break; len = b.readUInt16BE(2); off = 4; }
    else if (len === 127) { if (b.length < 10) break; len = Number(b.readBigUInt64BE(2)); off = 10; }
    const maskLen = masked ? 4 : 0;
    if (b.length < off + maskLen + len) break;

    const mask = masked ? b.subarray(off, off + 4) : null;
    off += maskLen;
    const payload = Buffer.from(b.subarray(off, off + len));
    if (mask) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
    state.buf = b.subarray(off + len);

    if (opcode === 0x8) { out.push({ type: 'close' }); continue; }
    if (opcode === 0x9) { out.push({ type: 'ping', payload }); continue; }
    if (opcode === 0xa) continue;
    if (opcode === 0x1 || opcode === 0x2) out.push({ type: 'text', text: payload.toString('utf8') });
  }
  return out;
}

/* ---------------- 房间 ---------------- */
const rooms = new Map();     // code -> { code, members: [ws], createdAt, lastAt }
const clients = new Set();

function newCode() {
  for (let i = 0; i < 500; i++) {
    const code = String(1000 + Math.floor(Math.random() * 9000));
    if (!rooms.has(code)) return code;
  }
  // 极端情况：复用最久未活动的房间
  let oldest = null, oldestAt = Infinity;
  for (const [code, r] of rooms) if (r.lastAt < oldestAt) { oldestAt = r.lastAt; oldest = code; }
  rooms.delete(oldest);
  return oldest;
}

function send(ws, obj) {
  if (ws.destroyed || !ws.writable) return;
  try { ws.write(encodeFrame(JSON.stringify(obj))); } catch { /* 忽略断线 */ }
}

function roomBroadcast(room, obj, except) {
  for (const m of room.members) if (m !== except) send(m, obj);
}

function cleanup() {
  const now = Date.now();
  for (const [code, room] of rooms) {
    if (room.members.length === 0 || now - room.lastAt > ROOM_TTL) {
      for (const m of room.members) { m.room = null; }
      rooms.delete(code);
    }
  }
}
setInterval(cleanup, 60 * 1000).unref();

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key) { socket.destroy(); return; }
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${wsAccept(key)}\r\n\r\n`
  );
  socket.setNoDelay(true);

  const ws = socket;
  ws.room = null;
  ws.id = crypto.randomBytes(4).toString('hex');
  const state = { buf: Buffer.alloc(0) };
  clients.add(ws);

  send(ws, { t: 'hello', id: ws.id });

  ws.on('data', chunk => {
    let frames;
    try { frames = decodeFrames(state, chunk); } catch { return; }
    for (const f of frames) {
      if (f.type === 'close') { ws.end(); continue; }
      if (f.type === 'ping') { continue; }
      if (f.type !== 'text') continue;

      let msg;
      try { msg = JSON.parse(f.text); } catch { continue; }
      handle(ws, msg);
    }
  });

  // upgrade 出来的 socket 可能处于 allowHalfOpen，光等 'close' 会一直 CLOSE_WAIT
  // 所以 'end' / 'error' / 'close' 都收敛到同一个清理函数
  let gone = false;
  const onGone = () => {
    if (gone) return;
    gone = true;
    clients.delete(ws);
    const room = ws.room && rooms.get(ws.room);
    if (room) {
      room.members = room.members.filter(m => m !== ws);
      room.lastAt = Date.now();
      roomBroadcast(room, { t: 'peer-left' });
      if (room.members.length === 0) rooms.delete(room.code);
    }
    ws.room = null;
    try { ws.destroy(); } catch {}
  };

  ws.on('end', onGone);
  ws.on('close', onGone);
  ws.on('error', onGone);
});

function handle(ws, msg) {
  switch (msg.t) {
    case 'create': {
      leaveRoom(ws);
      const code = newCode();
      const room = { code, members: [ws], createdAt: Date.now(), lastAt: Date.now() };
      rooms.set(code, room);
      ws.room = code;
      send(ws, { t: 'room', code, role: 'host', waiting: true });
      break;
    }
    case 'join': {
      const code = String(msg.code || '').replace(/\D/g, '');
      if (code.length !== 4) return send(ws, { t: 'error', msg: '房间码是四位数字' });
      const room = rooms.get(code);
      if (!room) return send(ws, { t: 'error', msg: '房间不存在或已过期' });
      if (room.members.length >= 2) return send(ws, { t: 'error', msg: '这个房间已经满员' });
      leaveRoom(ws);
      room.members.push(ws);
      room.lastAt = Date.now();
      ws.room = code;
      send(ws, { t: 'room', code, role: 'guest', waiting: false });
      roomBroadcast(room, { t: 'peer-joined' }, ws);
      break;
    }
    case 'relay': {
      const room = ws.room && rooms.get(ws.room);
      if (!room) return;
      room.lastAt = Date.now();
      roomBroadcast(room, { t: 'relay', payload: msg.payload }, ws);
      break;
    }
    case 'leave': leaveRoom(ws); break;
    case 'ping': send(ws, { t: 'pong' }); break;
    default: break;
  }
}

function leaveRoom(ws) {
  const room = ws.room && rooms.get(ws.room);
  if (room) {
    room.members = room.members.filter(m => m !== ws);
    roomBroadcast(room, { t: 'peer-left' });
    if (room.members.length === 0) rooms.delete(room.code);
  }
  ws.room = null;
}

server.listen(PORT, () => {
  const nets = Object.values(os.networkInterfaces()).flat()
    .filter(n => n && n.family === 'IPv4' && !n.internal)
    .map(n => n.address);
  console.log(`\n  照见 · 服务器已启动`);
  console.log(`  本机   http://localhost:${PORT}`);
  for (const ip of nets) console.log(`  局域网 http://${ip}:${PORT}   ← 手机用这个`);
  console.log(`\n  房间码：4 位数字，双方输入同一个即可对局。服务器不保存任何照片。\n`);
});
