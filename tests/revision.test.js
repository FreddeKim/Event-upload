// 수정본 올리기: 완료된 요청 폴더에만, 같은 이름은 새 버전으로
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadCore, sheetValues } = require('./fixtures');
const CORE = loadCore();

test('폴더 링크에서 ID 추출 (공유 링크 꼬리 포함)', () => {
  assert.equal(CORE.folderIdFromUrl('https://drive.google.com/drive/folders/1AJng_w-8C'), '1AJng_w-8C');
  assert.equal(CORE.folderIdFromUrl('https://drive.google.com/drive/folders/abc123?usp=sharing'), 'abc123');
  assert.equal(CORE.folderIdFromUrl('https://x'), '');
});

test('완료된 요청의 N열 폴더만 허용', () => {
  const v = sheetValues();
  v[14][13] = 'https://drive.google.com/drive/folders/DONE_FOLDER?usp=sharing'; // 15행: 김준우 완료 행
  assert.equal(CORE.isCompletedFolder(v, '김준우', 'DONE_FOLDER'), true);
  assert.equal(CORE.isCompletedFolder(v, '김준우', 'OTHER'), false);     // 아무 폴더 X
  assert.equal(CORE.isCompletedFolder(v, '정왕빈', 'DONE_FOLDER'), false); // 다른 디자이너의 완료 폴더 X
  assert.equal(CORE.isCompletedFolder(v, '김준우', ''), false);
});

test('수정본: 같은 이름 = 교체(새 버전), 새 이름 = 추가', () => {
  const plans = CORE.planUploads(
    [{ name: 'page_01.jpg', size: 1 }, { name: 'page_02.jpg', size: 1 }, { name: 'extra.png', size: 1 }],
    [{ id: 'F1', name: 'page_01.jpg' }, { id: 'F2', name: 'page_02.jpg' }]);
  assert.deepEqual([...plans].map(p => [p.name, p.action, p.fileId || null]),
    [['page_01.jpg', 'overwrite', 'F1'], ['page_02.jpg', 'overwrite', 'F2'], ['extra.png', 'create', null]]);
});
