const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadCore } = require('./fixtures');
const CORE = loadCore();
const T = { SHEET_ID: 'testSheet', ROOT_FOLDER_ID: 'testRoot' };
const ro = (sheet, root, flag) => CORE.isReadOnly({ SHEET_ID: sheet, ROOT_FOLDER_ID: root, READ_ONLY: flag }, T);

test('읽기 전용: 테스트 환경은 허용, 회사 환경은 off 라고 적어야만 허용', () => {
  assert.equal(ro('testSheet', 'testRoot', ''), false);
  assert.equal(ro('testSheet', 'testRoot', 'on'), true);
  assert.equal(ro('real', 'realRoot', ''), true);
  assert.equal(ro('real', 'realRoot', undefined), true);
  assert.equal(ro('real', 'realRoot', 'off'), false);
});

test('읽기 전용: 시트·드라이브 중 한쪽만 테스트면 off 여도 막는다', () => {
  assert.equal(ro('real', 'testRoot', 'off'), true);
  assert.equal(ro('testSheet', 'realRoot', 'off'), true);
});

test('쓰는 서버 함수는 모두 다른 일을 하기 전에 읽기 전용을 확인한다', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'Code.gs'), 'utf8');
  for (const fn of ['apiPrepareUpload', 'apiPrepareRevision', 'apiComplete']) {
    const body = src.split('function ' + fn + '(')[1].split('\n}')[0];
    const at = body.indexOf('assertWritable_(');
    assert.ok(at > 0, fn);
    assert.ok(!/createFolder|setValue|getOAuthToken|waitLock/.test(body.slice(0, at)), fn);
  }
});

const task = { yymm: '2701', country: '일본', keyword: '1월 팝업 1차 일본어 인쇄용', round: 1, roundFolder: '01.팝업1차', branchFolder: '잠실', purpose: '인쇄용' };
const tree = kids => id => kids[id] || [];

test('경로: 루트에 연도 폴더가 있으면 연도 칸을 거친다 (회사 드라이브)', () => {
  const r = CORE.resolvePath(task, 'root', tree({ root: [{ id: 'y26', name: '2026' }, { id: 'y27', name: '2027' }, { id: 'x', name: '상단 이미지' }], y27: [{ id: 'm', name: '2701_SNS해외' }] }));
  assert.deepEqual(Array.from(r.segments).slice(0, 3).map(s => s.name + ':' + s.status), ['2027:exists', '2701_SNS해외:exists', '일본:new']);
  assert.equal(r.lastExistingId, 'm');
});

test('경로: 새해 연도 폴더가 아직 없으면 연도부터 만든다', () => {
  const r = CORE.resolvePath(task, 'root', tree({ root: [{ id: 'y26', name: '2026' }] }));
  assert.deepEqual(Array.from(CORE.foldersToCreate(r)).slice(0, 2), ['2027', '2701_SNS해외']);
});

test('경로: 연도 폴더가 없는 드라이브(테스트)는 예전 그대로 연월부터', () => {
  const r = CORE.resolvePath(task, 'root', tree({ root: [{ id: 'm', name: '2701_SNS해외' }] }));
  assert.equal(r.segments[0].name, '2701_SNS해외');
});

test('헤더: 회사 시트 모양 (둘째 줄 설명, 숨겨진 키워드(지역) 열)', () => {
  const head = ['요청 일자\n(*형식: 2025-00-00)', '업로드 일자\n(*형식:2025-00-00)', '채널 구분', 'AI여부', '아이디', '지점', '키워드(지역)',
    '키워드(시술/진료과/일반)\n*키워드에 시술명 없을 경우 괄호로 추가 표기', '요청사항\n*선택 입력', '팀', '담당\n마케터', '컨펌 완료', '상세 기획안',
    '디자인파일', '디자인 수정\n요청', ' 디자이너', '작업완료', '작업 소요시간', '1차 수정', '2차 수정'];
  const c = CORE.findHeader([['제목'], head]).cols;
  assert.deepEqual([c.uploadDate, c.keyword, c.designFile, c.designer, c.done, c.minutes], [1, 7, 13, 15, 16, 17]);
});
