// 세 파일의 배포 버전이 같은지 — 하나만 올리고 깜빡하는 사고를 코드 단계에서 막는다
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = f => fs.readFileSync(path.join(__dirname, '..', f.includes('/') ? '' : 'src', f), 'utf8');
const pick = (src, re) => (src.match(re) || [])[1];

test('Core.gs · Code.gs · Index.html 버전 문자열이 모두 같다', () => {
  const core = pick(read('Core.gs'), /var VERSION = '([^']+)'/);
  const code = pick(read('Code.gs'), /var CODE_VERSION = '([^']+)'/);
  const client = pick(read('Index.html'), /var CLIENT_VERSION = '([^']+)'/);
  assert.ok(core && code && client, '버전 선언을 찾을 수 없음');
  assert.equal(code, core);
  assert.equal(client, core);
});

test('PWA 화면(pwa/js/config.js) 버전도 서버와 같다', () => {
  const core = pick(read('Core.gs'), /var VERSION = '([^']+)'/);
  const pwa = pick(read('pwa/js/config.js'), /var CLIENT_VERSION = '([^']+)'/);
  assert.equal(pwa, core);
});
