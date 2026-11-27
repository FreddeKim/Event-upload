// 완료 탭: 내가 완료한 이벤트 요청 목록
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadCore, sheetValues } = require('./fixtures');
const CORE = loadCore();

const r = (up, acc, br, kw, ch, designer, url, done, min) =>
  ['2026-11-20', up, ch, '', acc, br, '', kw, '', '', '', '', '', url, '', designer, done, min];

function sheet() {
  const v = sheetValues().slice(0, 11);
  v.push(
    r('2026-11-27', 'drevers_th', '24. 닥터에버스 광주상무', '12월 팝업 1차 태국어 인쇄용', '인쇄용(A4)', '김준우', 'https://drive.google.com/drive/folders/A', 'O', '10'),
    r('2026-11-17', 'drevers_tw', '20.닥터에버스 명동', '11월 팝업 4차 대만어 인쇄용', '인쇄용(A4)', '김준우', 'https://drive.google.com/drive/folders/B', 'O', '15'),
    r('2026-12-04', 'drevers_jp', '13.닥터에버스 잠실', '12월 첫방문 리사이징 일본어', '인스타(해외)', '김준우', 'https://drive.google.com/drive/folders/C', 'O', ''),
    r('2026-11-27', 'drevers_jp', '13.닥터에버스 잠실', '12월 팝업 1차 일본어 인쇄용', '인쇄용(A4)', '김준우', '', '', ''),      // 미완료
    r('2026-11-27', 'drevers_jp', '15.닥터에버스 청담', '12월 팝업 1차 일본어 인쇄용', '인쇄용(A4)', '정왕빈', 'x', 'O', '20'),   // 다른 디자이너
    r('2026-11-27', 'drevers_tw', '19.닥터에버스 강남', '12월 팝업 1차 대만어 홈페이지', '홈페이지(해외)', '김준우', 'x', 'O', '5'), // 홈페이지
    r('2026-11-27', 'drevers_jp', '13.닥터에버스 잠실', '12월 SNS 일본어', '인스타(해외)', '김준우', 'x', 'O', '5'),           // 대상 이벤트 아님
  );
  return v;
}

test('내가 완료한 이벤트 요청만, 최신 업로드일 순', () => {
  const res = CORE.buildCompletedList(sheet(), '김준우');
  assert.deepEqual([...res.items].map(x => x.uploadDate), ['2026-12-04', '2026-11-27', '2026-11-17']);
  const [a, b] = res.items;
  assert.deepEqual([a.eventName, a.purpose, a.branchFolder, a.minutes], ['첫방문', '리사이징', '잠실', null]); // 소요시간 빈칸 → null
  assert.deepEqual([b.country, b.purpose, b.minutes, b.designFile], ['태국', '인쇄용', 10, 'https://drive.google.com/drive/folders/A']);
  assert.equal(res.totalMinutes, 25);
});

test('기간: since(YYYY-MM-DD) 이후 업로드일만', () => {
  const res = CORE.buildCompletedList(sheet(), '김준우', '2026-11-20');
  assert.deepEqual([...res.items].map(x => x.uploadDate), ['2026-12-04', '2026-11-27']);
  assert.equal(res.totalMinutes, 10);
  assert.equal(CORE.dateKey('2026. 11. 7'), '2026-11-07');
});
