// 실행: node tests/bridge-fake-server.js [port] [허용주소]
// 실제 구글 없이 연결 다리 코드를 검증하기 위한 가짜 Apps Script.
// Apps Script 웹앱처럼 "바깥 창(127.0.0.1) 안의 안쪽 창(localhost)" 두 겹 구조로 Bridge.html 을 띄운다.
//   /exec?bridge=1  바깥 창 → iframe /inner (다른 주소)
//   /inner          src/Bridge.html (템플릿 치환) + google.script.run 가짜
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const PORT = +(process.argv[2] || 8771);
const ALLOWED = (process.argv[3] || 'http://localhost:8770').split(',');
const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'Bridge.html'), 'utf8');
const version = (fs.readFileSync(path.join(__dirname, '..', 'src', 'Code.gs'), 'utf8').match(/CODE_VERSION = '([^']+)'/) || [])[1];

const fakeRun = `<script>
window.google = { script: {} };
Object.defineProperty(google.script, 'run', { get: function () {
  var ok, fail, r = {
    withSuccessHandler: function (f) { ok = f; return r; },
    withFailureHandler: function (f) { fail = f; return r; },
    apiWhoAmI: function () { setTimeout(function () { ok({ email: 'tester@daplan.com', domain: 'daplan.com', versions: {}, token: 'FAKE' }); }, 50); },
    apiGetTasks: function () { setTimeout(function () { ok({ tasks: [1, 2, 3], problems: [], loadedAt: '12:00:00' }); }, 50); },
    apiComplete: function () { setTimeout(function () { fail(new Error('가짜 실패')); }, 50); }
  };
  return r;
}});
</script>`;

const inner = src
  .replace('<?!= JSON.stringify(origins) ?>', JSON.stringify(ALLOWED))
  .replace('<?!= JSON.stringify(version) ?>', JSON.stringify(version))
  .replace('<script>', fakeRun + '\n<script>');

http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  if (u.pathname === '/exec') return res.end(`<!doctype html><iframe src="http://localhost:${PORT}/inner"></iframe>`);
  if (u.pathname === '/inner') return res.end(inner);
  res.end('not found');
}).listen(PORT, '0.0.0.0', () => console.log('fake bridge http://127.0.0.1:' + PORT + '/exec  허용: ' + ALLOWED.join(',')));
