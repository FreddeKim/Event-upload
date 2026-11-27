// 텔레그램 완료 알림: 협업 시트 기존 스크립트(condesign_tel.gs)와 같은 조건·같은 문구인지
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadCore } = require('./fixtures');
const CORE = loadCore();

const URL = 'https://drive.google.com/drive/folders/abc';

test('문구: F줄(숫자·마침표 제거) + "H 작업이 완료되었습니다." + N링크', () => {
  assert.equal(CORE.completionMessage('24. 닥터에버스 광주상무', '12월 팝업 1차 태국어 인쇄용', URL),
    '닥터에버스 광주상무\n12월 팝업 1차 태국어 인쇄용 작업이 완료되었습니다.\n' + URL);
  assert.equal(CORE.completionMessage('13.닥터에버스 잠실', '12월 첫방문 리사이징 일본어', URL),
    '닥터에버스 잠실\n12월 첫방문 리사이징 일본어 작업이 완료되었습니다.\n' + URL);
});

test('문구: 지점이 숫자뿐이거나 비면 F줄 생략, 링크가 아니면 링크 생략', () => {
  assert.equal(CORE.completionMessage('', '12월 오픈이벤트 영어', ''), '12월 오픈이벤트 영어 작업이 완료되었습니다.');
  assert.equal(CORE.completionMessage('13.', '12월 월이벤트 일본어', 'x'), '12월 월이벤트 일본어 작업이 완료되었습니다.');
});

test('알림 대상: 평일 · 첫방문 · 월이벤트 · 팝업 · 오픈 (기존 H_KEYWORDS 와 동일)', () => {
  ['12월 평일이벤트 리사이징', '12월 첫방문', '1월 월이벤트', '12월 팝업 1차', '12월 오픈이벤트']
    .forEach(k => assert.equal(CORE.shouldNotify(k), true, k));
  assert.equal(CORE.shouldNotify('12월 SNS 일본어'), false);
});

test('완료 계획에 알림용 지점·키워드가 담긴다', () => {
  const { sheetValues } = require('./fixtures');
  const v = sheetValues();
  const h = CORE.findHeader(v);
  const key = CORE.parseRow(v[13], h.cols, 14).key; // 14행: 태국 광주상무 인쇄용
  const plan = CORE.planCompletion(v, key, '김준우', URL, 10);
  assert.equal(plan.branch, '24. 닥터에버스 광주상무');
  assert.equal(plan.keyword, '12월 팝업 1차 태국어 인쇄용');
});
