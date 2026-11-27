// 이벤트 종류 확장: 팝업 + 상시이벤트(평일한정 · 첫방문 · 오픈)
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadCore, sheetValues, makeDrive } = require('./fixtures');
const CORE = loadCore();

const r = (acc, br, kw, ch = '인스타(해외)') =>
  ['2026-11-20', '2026-11-27', ch, '', acc, br, '', kw, '', '', '', '', '', '', '', '김준우', '', ''];

function sheetWith(rows) {
  const v = sheetValues().slice(0, 11); // 헤더 11행까지
  v.push(...rows);
  return v;
}

test('키워드로 이벤트 종류 판정 (협업 시트 실제 표기)', () => {
  const kind = kw => (CORE.eventTypeOf(kw) || {}).key || null;
  assert.equal(kind('12월 첫방문 리사이징 일본어'), 'firstVisit');
  assert.equal(kind('12월 평일이벤트 리사이징 대만어'), 'weekday');
  assert.equal(kind('12월 평일한정 인쇄용 영어'), 'weekday');
  assert.equal(kind('12월 오픈이벤트 인쇄용 태국어'), 'open');
  assert.equal(kind('12월 팝업 1차 일본어 인쇄용'), 'popup');
  assert.equal(kind('12월 첫 방문 리사이징 중국어'), 'firstVisit'); // 띄어쓰기 변형
  assert.equal(kind('12월 월이벤트 일본어 인쇄용'), 'monthly');
  assert.equal(kind('12월 이벤트 첫방문 리사이징'), 'firstVisit');  // "12월이벤트"로 붙어도 첫방문이 우선
  assert.equal(kind('12월 SNS 일본어'), null);                     // SNS 는 대상 아님
});

test('월이벤트: 01.월이벤트 / 지점 / 용도 (하위 칸 없음)', () => {
  const drive = makeDrive({ '2612_SNS해외': { '일본': {
    '01.월이벤트': { '잠실': { '인쇄용': {} } }, '02.팝업이벤트': {}, '04.상시이벤트': {} } } });
  const v = sheetWith([
    r('drevers_jp', '13.닥터에버스 잠실', '12월 월이벤트 일본어 인쇄용', '인쇄용(A4)'),
    r('drevers_jp', '13.닥터에버스 잠실', '12월 월이벤트 일본어 리사이징'),
  ]);
  const [pr, rs] = CORE.buildTaskList(v, '김준우').tasks;
  assert.deepEqual([pr.eventKey, pr.eventFolder, pr.subFolder, pr.eventLabel], ['monthly', '01.월이벤트', null, '12월 월이벤트']);
  const a = CORE.resolvePath(pr, drive.rootId, drive.listChildren);
  assert.equal(a.status, 'ready');
  assert.deepEqual([...a.segments].map(s => s.name), ['2612_SNS해외', '일본', '01.월이벤트', '잠실', '인쇄용']);
  const b = CORE.resolvePath(rs, drive.rootId, drive.listChildren);
  assert.deepEqual([...CORE.foldersToCreate(b)], ['리사이징']);
});

test('상시이벤트 요청도 목록에 들어오고, 회차 없이도 문제 없음', () => {
  const v = sheetWith([
    r('drevers_jp', '13.닥터에버스 잠실', '12월 첫방문 리사이징 일본어'),
    r('drevers_tw', '13.닥터에버스 잠실', '12월 평일이벤트 인쇄용 대만어', '인쇄용(A4)'),
    r('drevers_th', '24. 닥터에버스 광주상무', '12월 오픈이벤트 리사이징 태국어'),
    r('drevers_jp', '13.닥터에버스 잠실', '12월 SNS 일본어'),
  ]);
  const res = CORE.buildTaskList(v, '김준우');
  assert.equal(res.tasks.length, 3);
  assert.equal(res.problems.length, 0);
  assert.equal(res.excluded.notPopup, 1); // SNS
  const [a, b, c] = res.tasks;
  assert.deepEqual([a.eventKey, a.eventFolder, a.subFolder, a.purpose, a.yymm, a.eventLabel],
    ['firstVisit', '04.상시이벤트', '02.첫방문이벤트', '리사이징', '2612', '12월 첫방문']);
  assert.deepEqual([b.eventKey, b.subFolder, b.purpose], ['weekday', '01.평일한정이벤트', '인쇄용']);
  assert.deepEqual([c.eventKey, c.subFolder, c.branchFolder], ['open', '03.오픈이벤트', '광주상무']);
});

test('상시이벤트 경로: 기존 폴더 매칭 (공백·번호 변형 허용)', () => {
  const drive = makeDrive({
    '2612_SNS해외': { '중국': {
      '02.팝업이벤트': {},
      '04.상시이벤트': {
        '01.평일한정이벤트': { '잠실': { '리사이징': {} } },
        '02.첫방문 이벤트': { '잠실': { '인쇄용': {} } },
        '03.오픈이벤트': {},
      } } },
  });
  const v = sheetWith([
    r('drevers_cn', '13.닥터에버스 잠실', '12월 평일이벤트 리사이징 중국어'),
    r('drevers_cn', '13.닥터에버스 잠실', '12월 첫방문 인쇄용 중국어', '인쇄용(A4)'),
    r('drevers_cn', '13.닥터에버스 잠실', '12월 오픈이벤트 리사이징 중국어'),
  ]);
  const [wk, fv, op] = CORE.buildTaskList(v, '김준우').tasks.map(t => CORE.resolvePath(t, drive.rootId, drive.listChildren));
  const names = res => res.segments.map(s => (s.status === 'new' ? '+' : '') + s.name).join('/');
  assert.equal(wk.status, 'ready');
  assert.equal(names(wk), '2612_SNS해외/중국/04.상시이벤트/01.평일한정이벤트/잠실/리사이징');
  assert.equal(fv.status, 'ready');
  assert.equal(names(fv), '2612_SNS해외/중국/04.상시이벤트/02.첫방문 이벤트/잠실/인쇄용'); // 기존 폴더명 그대로
  assert.equal(op.status, 'create');
  assert.deepEqual([...CORE.foldersToCreate(op)], ['잠실', '리사이징']);
});

test('상시이벤트 폴더가 아예 없으면 04.상시이벤트부터 만든다 (팝업이벤트와 섞이지 않음)', () => {
  const drive = makeDrive({ '2612_SNS해외': { '일본': { '02.팝업이벤트': { '01.팝업1차': {} } } } });
  const v = sheetWith([r('drevers_jp', '13.닥터에버스 잠실', '12월 첫방문 리사이징 일본어')]);
  const res = CORE.resolvePath(CORE.buildTaskList(v, '김준우').tasks[0], drive.rootId, drive.listChildren);
  assert.equal(res.status, 'create');
  assert.deepEqual([...CORE.foldersToCreate(res)], ['04.상시이벤트', '02.첫방문이벤트', '잠실', '리사이징']);
});

test('용도는 C열 채널 구분 기준, C열이 비었을 때만 키워드', () => {
  assert.equal(CORE.purposeOf('인쇄용(A4)', '12월 첫방문 일본어'), '인쇄용');        // 키워드에 "인쇄" 없어도
  assert.equal(CORE.purposeOf('인스타(해외)', '12월 팝업 1차 일본어 인쇄용'), '리사이징'); // C열이 우선
  assert.equal(CORE.purposeOf('인스타(해외)', '12월 팝업 1차 중국어 위챗'), '리사이징');
  assert.equal(CORE.purposeOf(' 인쇄용 (A4) ', ''), '인쇄용');                      // 공백 변형
  assert.equal(CORE.purposeOf('', '12월 평일이벤트 인쇄용 대만어'), '인쇄용');       // C열 빈칸 → 키워드
  assert.equal(CORE.purposeOf('', '12월 평일이벤트 대만어'), '리사이징');

  const v = sheetWith([r('drevers_jp', '13.닥터에버스 잠실', '12월 첫방문 일본어', '인쇄용(A4)')]);
  assert.equal(CORE.buildTaskList(v, '김준우').tasks[0].purpose, '인쇄용');
});

test('팝업 요청은 기존과 동일 (회차 폴더 사용, 라벨에 회차)', () => {
  const v = sheetWith([r('drevers_jp', '13.닥터에버스 잠실', '12월 팝업 1차 일본어 인쇄용', '인쇄용(A4)')]);
  const t = CORE.buildTaskList(v, '김준우').tasks[0];
  assert.deepEqual([t.eventKey, t.eventFolder, t.subFolder, t.eventLabel], ['popup', '02.팝업이벤트', '01.팝업1차', '12월 팝업 1차']);
});
