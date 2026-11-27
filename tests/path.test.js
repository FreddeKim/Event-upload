// 2단계: 드라이브 경로 해석 — PLAN.md 6절 기대 결과와 대조
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadCore, sheetValues, makeDrive, TREE } = require('./fixtures');
const CORE = loadCore();

function resolveAll(tree) {
  const drive = makeDrive(tree);
  const { tasks } = CORE.buildTaskList(sheetValues(), '김준우');
  const byRow = {};
  tasks.forEach(t => { byRow[t.row] = CORE.resolvePath(t, drive.rootId, drive.listChildren); });
  return { byRow, drive };
}
const pathOf = res => res.segments.map(s => (s.status === 'new' ? '+' : '') + s.name).join('/');

test('PLAN 6절 기대 결과', () => {
  const { byRow } = resolveAll();

  // 경로 전부 존재
  assert.equal(byRow[12].status, 'ready');
  assert.equal(pathOf(byRow[12]), '2612_SNS해외/일본/02.팝업이벤트/01.팝업1차/잠실/인쇄용');
  assert.ok(byRow[12].targetId);
  assert.equal(byRow[13].status, 'ready');

  // 태국: 회차 폴더 공백 변형 + 시트 지점값 '24. 닥터에버스 광주상무' → '광주상무'
  assert.equal(byRow[14].status, 'ready');
  assert.equal(pathOf(byRow[14]), '2612_SNS해외/태국/02.팝업이벤트/01.팝업 1차/광주상무/인쇄용');

  // 중국: 지점부터 신규
  assert.equal(byRow[16].status, 'create');
  assert.equal(byRow[16].firstNewIndex, 4);
  assert.equal(pathOf(byRow[16]), '2612_SNS해외/중국/02.팝업이벤트/01.팝업1차/+잠실/+인쇄용');
  assert.equal(pathOf(byRow[17]), '2612_SNS해외/중국/02.팝업이벤트/01.팝업1차/+잠실/+리사이징'); // 위챗
  assert.ok(byRow[16].lastExistingId);

  // 영어: 회차부터 신규
  assert.equal(byRow[18].firstNewIndex, 3);
  assert.equal(pathOf(byRow[18]), '2612_SNS해외/영어/02.팝업이벤트/+01.팝업1차/+잠실/+리사이징');

  // 대만: 리사이징 존재 / 인쇄용만 신규
  assert.equal(byRow[19].status, 'ready');
  assert.equal(byRow[20].status, 'create');
  assert.equal(byRow[20].firstNewIndex, 5);

  // 11월 4차 → 2611 기존
  assert.equal(byRow[22].status, 'ready');
  assert.equal(pathOf(byRow[22]), '2611_SNS해외/대만/02.팝업이벤트/04.팝업4차/명동/인쇄용');

  // 연도 넘김 → 2701 부터 신규
  assert.equal(byRow[24].firstNewIndex, 0);
  assert.equal(pathOf(byRow[24]), '+2701_SNS해외/+일본/+02.팝업이벤트/+01.팝업1차/+잠실/+리사이징');
});

test('같은 칸에 후보가 둘이면 ambiguous 로 막는다', () => {
  const tree = JSON.parse(JSON.stringify(TREE));
  tree['2612_SNS해외']['일본']['02.팝업이벤트']['01.팝업 1차'] = {}; // 01.팝업1차 와 중복
  const { byRow } = resolveAll(tree);
  assert.equal(byRow[12].status, 'ambiguous');
  assert.equal(byRow[12].targetId, null);
  const amb = byRow[12].segments.find(s => s.status === 'ambiguous');
  assert.deepEqual([...amb.candidates].sort(), ['01.팝업 1차', '01.팝업1차']);
  assert.equal(byRow[12].segments[5].status, 'unknown');
});

test('번호·브랜드가 붙은 옛 지점 폴더도 같은 지점으로 인정', () => {
  const tree = JSON.parse(JSON.stringify(TREE));
  const r1 = tree['2612_SNS해외']['일본']['02.팝업이벤트']['01.팝업1차'];
  r1['13.닥터에버스 잠실'] = r1['잠실'];
  delete r1['잠실'];
  const { byRow } = resolveAll(tree);
  assert.equal(byRow[12].status, 'ready');
  assert.equal(byRow[12].segments[4].name, '13.닥터에버스 잠실');
});

test('회차 숫자가 다르면 다른 폴더 (1차 ≠ 10차)', () => {
  const tree = JSON.parse(JSON.stringify(TREE));
  tree['2612_SNS해외']['영어']['02.팝업이벤트']['10.팝업10차'] = {};
  const { byRow } = resolveAll(tree);
  assert.equal(byRow[18].firstNewIndex, 3);
});

test('연월 폴더는 접두어로 매칭 (2612_SNS 해외 같은 변형 허용)', () => {
  const tree = JSON.parse(JSON.stringify(TREE));
  tree['2612_SNS 해외'] = tree['2612_SNS해외'];
  delete tree['2612_SNS해외'];
  const { byRow } = resolveAll(tree);
  assert.equal(byRow[12].status, 'ready');
});
