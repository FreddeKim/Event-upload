// 3단계: 업로드 계획 (폴더 생성 목록, 파일별 처리 방법)
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadCore, sheetValues, makeDrive } = require('./fixtures');
const CORE = loadCore();

function resolved(row) {
  const drive = makeDrive();
  const t = CORE.buildTaskList(sheetValues(), '김준우').tasks.find(x => x.row === row);
  return CORE.resolvePath(t, drive.rootId, drive.listChildren);
}

test('생성할 폴더 목록: 첫 신규 칸부터 끝까지', () => {
  assert.deepEqual([...CORE.foldersToCreate(resolved(12))], []);                       // ready
  assert.deepEqual([...CORE.foldersToCreate(resolved(20))], ['인쇄용']);
  assert.deepEqual([...CORE.foldersToCreate(resolved(16))], ['잠실', '인쇄용']);
  assert.deepEqual([...CORE.foldersToCreate(resolved(24))],
    ['2701_SNS해외', '일본', '02.팝업이벤트', '01.팝업1차', '잠실', '리사이징']);
});

test('파일별 처리: 신규 / 덮어쓰기 / 거절', () => {
  const plans = CORE.planUploads(
    [
      { name: 'p01.jpg', size: 10 },
      { name: 'p02.PNG', size: 10 },
      { name: 'p03.jpeg', size: 10 },
      { name: 'cover.psd', size: 10 },
      { name: 'p01.jpg', size: 12 },
      { name: 'p04.png', size: 10 },
    ],
    [{ id: 'X1', name: 'p04.png' }, { id: 'X2', name: 'old.jpg' }],
  );
  assert.deepEqual(plans.map(p => p.action), ['create', 'create', 'create', 'reject', 'reject', 'overwrite']);
  assert.match(plans[3].reason, /JPG·PNG/);
  assert.match(plans[4].reason, /두 번/);
  assert.equal(plans[5].fileId, 'X1');
});

test('25장 이상도 처리 (월이벤트 최대 25장)', () => {
  const files = Array.from({ length: 30 }, (_, i) => ({ name: `page_${String(i + 1).padStart(2, '0')}.jpg`, size: 1 }));
  const plans = CORE.planUploads(files, []);
  assert.equal(plans.filter(p => p.action === 'create').length, 30);
});
