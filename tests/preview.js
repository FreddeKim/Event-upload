// 실행: node tests/preview.js <출력경로.html>
// Index.html 의 google.script.run 을 가짜로 바꿔 로컬 브라우저에서 화면을 확인한다.
// 데이터는 tests/fixtures.js (테스트 시트 + 테스트 드라이브와 동일) 를 사용.
const fs = require('node:fs');
const path = require('node:path');
const { loadCore, sheetValues, makeDrive, TREE } = require('./fixtures');

const CORE = loadCore();
const root = path.join(__dirname, '..');

// 화면 확인용: '중복 폴더' 케이스를 하나 보여주기 위해 일본 회차 폴더를 중복시킨 트리 사용 옵션
const withAmbiguous = process.argv.includes('--ambiguous');
const tree = JSON.parse(JSON.stringify(TREE));
if (withAmbiguous) tree['2612_SNS해외']['태국']['02.팝업이벤트']['01.팝업1차'] = {};

const values = sheetValues();
// 확인 필요 예시 1건
values.push(['2026-11-20', '2026-11-27', '인스타(해외)', '', 'drevers_kr', '13.닥터에버스 잠실', '', '12월 팝업 일본어',
  '', '', '', '', '', '', '', '김준우', '', '']);

const drive = makeDrive(tree);
const result = CORE.buildTaskList(values, '김준우');
result.tasks.forEach(t => { t.resolved = CORE.resolvePath(t, drive.rootId, drive.listChildren); });
Object.assign(result, { designer: '김준우', sheetUrl: '#', loadedAt: '16:50:00' });

const stub = `<script>
window.google = { script: { run: (function () {
  var ok, fail;
  var api = {
    withSuccessHandler: function (f) { ok = f; return api; },
    withFailureHandler: function (f) { fail = f; return api; },
    apiGetTasks: function () { var d = ${JSON.stringify(result)}; setTimeout(function () { ok(d); }, 50); }
  };
  return api;
})() } };
</script>`;

const html = fs.readFileSync(path.join(root, 'src', 'Index.html'), 'utf8').replace('<script>', stub + '\n<script>');
const out = process.argv.find(a => a.endsWith('.html')) || path.join(root, 'preview.html');
fs.writeFileSync(out, html);
console.log('preview:', out, '| tasks', result.tasks.length, '| problems', result.problems.length,
  '| drive list calls', drive.calls);
