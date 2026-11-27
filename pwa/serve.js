// 실행: node pwa/serve.js  → http://localhost:8770 (localhost 는 https 없이도 PWA 설치 가능)
// 실험용 정적 서버. 실제 운영 주소(GitHub Pages 등)로 옮기면 필요 없다.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const PORT = +(process.argv[2] || 8770);
const dir = __dirname;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml' };

http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  const file = path.join(dir, path.normalize(p));
  if (!file.startsWith(dir) || path.basename(file) === 'serve.js' || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404); return res.end('not found');
  }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(file).pipe(res);
}).listen(PORT, 'localhost', () => console.log('PWA 시험 페이지: http://localhost:' + PORT));
