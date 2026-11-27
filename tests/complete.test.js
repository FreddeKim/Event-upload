// 4단계: 시트 완료 기입 계획 (행 재탐색, 안전장치, 기입 칸)
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadCore, sheetValues } = require('./fixtures');
const CORE = loadCore();

const URL = 'https://drive.google.com/drive/folders/abc_DEF-123';
const keyOf = (values, row) => {
  const h = CORE.findHeader(values);
  return CORE.parseRow(values[row - 1], h.cols, row).key;
};

test('N·Q·R 세 칸만 기입 (열 번호는 1부터)', () => {
  const v = sheetValues();
  const plan = CORE.planCompletion(v, keyOf(v, 12), '김준우', URL, '15');
  assert.equal(plan.row, 12);
  // Core 는 vm 컨텍스트에서 로드되므로 배열을 이쪽 realm 으로 복사해서 비교
  assert.deepEqual([...plan.writes].map(w => [w.row, w.col, w.value]), [
    [12, 14, URL],  // N 디자인파일
    [12, 17, 'O'],  // Q 작업완료
    [12, 18, 15],   // R 작업 소요시간 (숫자)
  ]);
});

test('화면을 띄운 뒤 정렬·행 삽입으로 위치가 바뀌어도 같은 요청을 찾는다', () => {
  const before = sheetValues();
  const key = keyOf(before, 20);                 // 대만 잠실 인쇄용
  const after = sheetValues();
  const data = after.splice(11);                 // 데이터 행(12행~)
  data.reverse();                                // 정렬 바뀜
  data.unshift(new Array(18).fill('새 요청'));   // 맨 위에 행 삽입
  after.push(...data);
  const plan = CORE.planCompletion(after, key, '김준우', URL, 10);
  const row = after[plan.row - 1];
  assert.equal(row[7], '12월 팝업 1차 대만어 (번체) 인쇄용');
  assert.equal(row[4], 'drevers_tw');
  assert.notEqual(plan.row, 20);
});

test('이미 완료된 행이면 막는다', () => {
  const v = sheetValues();
  assert.throws(() => CORE.planCompletion(v, keyOf(v, 15), '김준우', URL, 5), /이미 작업완료/);
});

test('담당 디자이너가 바뀌었으면 막는다', () => {
  const v = sheetValues();
  const key = keyOf(v, 12);
  v[11][15] = '정왕빈';
  assert.throws(() => CORE.planCompletion(v, key, '김준우', URL, 5), /디자이너/);
});

test('행을 못 찾거나 같은 내용 행이 둘이면 막는다', () => {
  const v = sheetValues();
  assert.throws(() => CORE.planCompletion(v, 'x|y|z', '김준우', URL, 5), /찾을 수 없습니다/);
  const key = keyOf(v, 12);
  v.push([...v[11]]);
  assert.throws(() => CORE.planCompletion(v, key, '김준우', URL, 5), /2개/);
});

const applyWrites = (values, writes) => {
  const v = values.map(r => [...r]);
  for (const w of writes) v[w.row - 1][w.col - 1] = String(w.value);
  return v;
};
const moveRow = (values, from, to) => { // 1-based, 데이터 행 이동 (정렬 흉내)
  const v = values.map(r => [...r]);
  const [r] = v.splice(from - 1, 1);
  v.splice(to - 1, 0, r);
  return v;
};

test('기입 후 검증: 정상이면 현재 위치를 돌려준다 (기입 후 정렬로 위치가 바뀌어도)', () => {
  const before = sheetValues();
  const key = keyOf(before, 20);
  const plan = CORE.planCompletion(before, key, '김준우', URL, 15);
  const after = moveRow(applyWrites(before, [...plan.writes]), 20, 21); // 기입 뒤 정렬 반영
  const r = CORE.verifyCompletion(before, after, key, URL);
  assert.equal(r.ok, true);
  assert.equal(r.row, 21);
});

test('기입 후 검증: 읽은 뒤·쓰기 전에 정렬되어 다른 행에 들어가면 잡아낸다', () => {
  const before = sheetValues();
  const key = keyOf(before, 20);
  const plan = CORE.planCompletion(before, key, '김준우', URL, 15);
  const sorted = moveRow(before, 20, 21);                 // 읽은 뒤 정렬 → 20행엔 다른 요청
  const after = applyWrites(sorted, [...plan.writes]);    // 옛 행 번호(20)에 기입
  const r = CORE.verifyCompletion(before, after, key, URL);
  assert.equal(r.ok, false);
  assert.deepEqual([...r.wrongRows], [20]);
});

test('기입 후 검증: 원래부터 같은 URL을 가진 다른 완료 행은 오탐하지 않는다', () => {
  const before = sheetValues();
  before[14][13] = URL;                                    // 15행(이미 완료)이 같은 폴더 URL 보유
  const key = keyOf(before, 20);
  const plan = CORE.planCompletion(before, key, '김준우', URL, 15);
  const r = CORE.verifyCompletion(before, applyWrites(before, [...plan.writes]), key, URL);
  assert.equal(r.ok, true);
  assert.equal(r.row, 20);
});

test('소요시간·URL 검증', () => {
  const v = sheetValues();
  const key = keyOf(v, 12);
  for (const bad of ['', '0', 'abc', '1.5', '-3', null]) {
    assert.throws(() => CORE.planCompletion(v, key, '김준우', URL, bad), /소요시간/, String(bad));
  }
  assert.equal(CORE.parseMinutes(' 25 '), 25);
  assert.throws(() => CORE.planCompletion(v, key, '김준우', 'https://evil.example/x', 5), /URL/);
});
