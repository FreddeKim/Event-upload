// 실행: node --test tests/
// Core.gs 를 Node 에서 그대로 불러와 테스트 시트와 같은 데이터로 검증한다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadCore, sheetValues: sheet } = require('./fixtures');
const CORE = loadCore();

// 경로 계산 불가 케이스용 행 생성기 (fixtures 와 같은 A~R 레이아웃)
const r = (req, up, ch, acc, br, kw, designer) =>
  [req, up, ch, '', acc, br, '', kw, '', '', '', '', '', '', '', designer, '', ''];

test('헤더 행과 열 위치를 이름으로 찾는다', () => {
  const h = CORE.findHeader(sheet());
  assert.equal(h.rowIndex, 10); // 11행
  assert.equal(h.cols.designFile, 13); // N
  assert.equal(h.cols.done, 16);       // Q
  assert.equal(h.cols.minutes, 17);    // R
  assert.equal(h.cols.keyword, 7);     // H
});

test('필수 열이 없으면 명확한 오류', () => {
  const v = sheet();
  v[10][13] = '파일';
  assert.throws(() => CORE.findHeader(v), /디자인파일/);
});

test('내 미완료 팝업 요청만 남기고 제외 사유를 센다', () => {
  const res = CORE.buildTaskList(sheet(), '김준우');
  assert.equal(res.tasks.length, 10);
  assert.equal(res.problems.length, 0);
  assert.deepEqual({ ...res.excluded }, { done: 1, homepage: 1, otherDesigner: 1, notPopup: 0 });
  assert.equal(res.headerRow, 11);
});

test('행별 경로 요소 계산', () => {
  const res = CORE.buildTaskList(sheet(), '김준우');
  const byRow = Object.fromEntries(res.tasks.map(t => [t.row, t]));

  assert.equal(byRow[12].country, '일본');
  assert.equal(byRow[12].yymm, '2612');
  assert.equal(byRow[12].roundFolder, '01.팝업1차');
  assert.equal(byRow[12].purpose, '인쇄용');
  assert.equal(byRow[13].purpose, '리사이징');

  assert.equal(byRow[17].purpose, '리사이징');   // 위챗 → 리사이징
  assert.equal(byRow[18].country, '영어');       // global → 영어
  assert.equal(byRow[19].purpose, '리사이징');   // "(번체)리사이징" 붙어 있음
  assert.equal(byRow[22].yymm, '2611');         // 11월 4차
  assert.equal(byRow[22].roundFolder, '04.팝업4차');
  assert.equal(byRow[24].yymm, '2701');         // 12월 업로드 + 1월 팝업 → 다음 해
});

test('업로드일 순 정렬', () => {
  const res = CORE.buildTaskList(sheet(), '김준우');
  assert.equal(res.tasks[0].row, 22);           // 2026-11-17
  assert.equal(res.tasks[res.tasks.length - 1].row, 24); // 2026-12-28
});

test('연월 계산 경계', () => {
  const d = (y, m) => ({ y, m, d: 1 });
  assert.equal(CORE.computeYYMM(d(2026, 12), 1), '2701');
  assert.equal(CORE.computeYYMM(d(2026, 12), 11), '2611'); // 늦게 올리는 11월 건
  assert.equal(CORE.computeYYMM(d(2027, 1), 12), '2612');  // 1월에 올리는 12월 건
  assert.equal(CORE.computeYYMM(d(2026, 11), 12), '2612');
});

test('키워드 띄어쓰기 변형', () => {
  assert.equal(CORE.parseKeyword('12월 팝업1차 일본어').round, 1);
  assert.equal(CORE.parseKeyword('12월팝업 10 차').round, 10);
  assert.equal(CORE.parseKeyword('12 월 팝업 1차').month, 12);
});

test('경로 계산 불가 요청은 problems 로 분리', () => {
  const v = sheet();
  v.push(r('2026-11-20', '2026-11-27', '인스타(해외)', 'drevers_kr', '13.닥터에버스 잠실', '12월 팝업 일본어', '김준우'));
  const res = CORE.buildTaskList(v, '김준우');
  assert.equal(res.problems.length, 1);
  assert.match(res.problems[0].issues.join(), /국가/);
  assert.match(res.problems[0].issues.join(), /팝업 N차/);
});

test('지점 폴더명은 번호·브랜드를 뗀 지점명', () => {
  assert.equal(CORE.branchFolderName('13.닥터에버스 잠실'), '잠실');
  assert.equal(CORE.branchFolderName('24. 닥터에버스 광주상무'), '광주상무');
  assert.equal(CORE.branchFolderName(' 25. 닥터에버스 건대'), '건대');
  assert.equal(CORE.branchFolderName('명동'), '명동');
  const res = CORE.buildTaskList(sheet(), '김준우');
  assert.equal(res.tasks.find(t => t.row === 14).branchFolder, '광주상무');
});

test('디자이너 이름 공백 차이 무시', () => {
  assert.equal(CORE.buildTaskList(sheet(), '김 준우').tasks.length, 10);
});
