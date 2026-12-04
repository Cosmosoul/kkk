#!/usr/bin/env node
// 《照见》本地开发用的静态服务器（仅此而已）
//
// 联机不走服务器：两台设备之间是 WebRTC 直连，信令靠二维码 / 复制粘贴交换。
// 这个文件只是让你在本机 http://localhost 上打开页面调试用。
//
// 用法： node server.js [端口]
//   node server.js 8080   →  http://localhost:8080
//
// 注意：局域网 IP 走 http 时浏览器不给摄像头，扫码会退化成「从相册选 / 粘贴」。
// 真机测扫码请用 HTTPS（比如直接部署到 GitHub Pages）。

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.argv[2]) || 8080;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml', '.webp': 'image/webp', '.ico': 'image/x-icon',
};

const server = http.createServer((req, res) => {
  let urlPath;
  try { urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname); }
  catch { res.writeHead(400); return res.end('bad url'); }

  if (urlPath === '/' || urlPath === '') urlPath = '/index.html';
  const filePath = path.join(ROOT, path.normalize(urlPath).replace(/^(\.\.[/\\])+/, ''));

  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403);
    return res.end('forbidden');
  }

  fs.stat(filePath, (err, st) => {
    if (err || !st.isFile()) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      return res.end('404  ' + urlPath);
    }
    res.writeHead(200, {
      'content-type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'content-length': st.size,
      'cache-control': 'no-cache',
    });
    fs.createReadStream(filePath).pipe(res);
  });
});

server.listen(PORT, () => {
  console.log(`照见 · 本地静态服务  →  http://localhost:${PORT}`);
  console.log('联机是 WebRTC 直连，不需要这个服务也能玩（Pages 上直接打开就行）。');
});
