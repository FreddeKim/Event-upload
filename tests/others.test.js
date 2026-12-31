// 그 밖의 업무(국내 전체 + 해외 홈페이지·썸네일) 목록과 국내 저장 경로
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadCore, sheetValues, domesticValues, DOMESTIC_TREE, makeDrive } = require('./fixtures');
const CORE = loadCore();
const plain = x => JSON.parse(JSON.stringify(x));

test('국내: 내 미완료만, 오래된 행은 세기만 한다', () => {
  const r = CORE.buildOtherList(domesticValues(), '김준우', true, '2026-10-01');
  assert.deepEqual(plain(r.items.map(t => t.row)), [13, 15, 16, 17, 14, 18]);
  assert.equal(r.old, 1);
  const t = r.items[0];
  assert.deepEqual([t.country, t.brand, t.purpose, t.planUrl.slice(0, 24)], ['국내', '플러스정형외과', '블로그', 'https://docs.google.com/']);
  assert.equal(r.items[1].brand, '닥터에버스');
});

test('해외: 홈페이지와 썸네일은 그 밖의 업무로, 올리기 목록과 겹치지 않는다', () => {
  const v = sheetValues();
  const thumb = [...v[11]]; thumb[2] = '썸네일'; thumb[5] = '0.닥터에버스 공통'; v.push(thumb);
  const other = CORE.buildOtherList(v, '김준우', false).items, tasks = CORE.buildTaskList(v, '김준우').tasks;
  assert.deepEqual(plain(other.map(t => t.purpose).sort()), ['썸네일', '홈페이지']);
  assert.ok(!other.some(o => tasks.some(t => t.row === o.row)));
});

test('국내 경로: 블로그=날짜 폴더, 카페=지난번 방식, 모르면 경로 없음', () => {
  const v = domesticValues(), drive = makeDrive(DOMESTIC_TREE), by = {};
  CORE.buildOtherList(v, '김준우', true, '2026-10-01').items.forEach(t => {
    const style = { cafe_date: 'date', cafe_branch: 'branch:광주상무' }[t.account] || '';
    const r = CORE.resolveDomestic(t, 'ROOT', drive.listChildren, style);
    by[t.row] = r && [r.status, r.segments.map(s => (s.status === 'new' ? '+' : '') + s.name).join(' / ')];
  });
  const base = '2026_블로그별 디자인파일 / 12월 / ';
  assert.deepEqual(plain(by[13]), ['ready', base + '블로그 / 12/24 / 261224_blog1_치매초기증상']);
  assert.deepEqual(plain(by[14]), ['create', base + '블로그 / +12/28 / +261228_blog1_통풍']);
  assert.deepEqual(plain(by[15]), ['ready', base + '블로그 / 12/24 / 261224_cafe_date_인천_리프테라2']);
  assert.deepEqual(plain(by[16]), ['create', base + '카페게시판 / 광주상무 / +261224_cafe_branch_쥬베룩']);
  assert.equal(by[17], null);
  assert.equal(by[18], null);
});

test('비슷한 키워드 폴더가 둘이면 이름이 똑같은 쪽, 없으면 중복으로 표시', () => {
  const t = { uploadDate: '2026-12-24', account: 'a', keyword: '리프테라', purpose: '블로그' };
  const tree = names => ({ '2026_블로그별 디자인파일': { '12월': { '블로그': { '12/24': Object.fromEntries(names.map(n => [n, {}])) } } } });
  const run = names => CORE.resolveDomestic(t, 'ROOT', makeDrive(tree(names)).listChildren, '');
  assert.equal(run(['261224_a_리프테라', '261224_a_리프테라2']).status, 'ready');
  assert.equal(run(['261224_a_리프테라2', '261224_a_리프테라3']).status, 'ambiguous');
});

test('카페: 같은 계정의 가장 최근 완료 폴더를 찾는다', () => {
  assert.equal(CORE.lastCafeFolder(domesticValues(), 'CAFE_DATE '), 'OLD_DATE');
  assert.equal(CORE.lastCafeFolder(domesticValues(), 'cafe_new'), '');
});

test('카페: 지점 안 게시판 폴더와 월이 빠진 폴더 이름도 찾는다', () => {
  const tree = { '2026_블로그별 디자인파일': { '12월': { '카페게시판': { '광주상무': { '맘스팡': { '261218_gj_광주 팝업 4차': {} }, '수다방': { '261218_gj_팝업 4차': {} } } } } } };
  const run = (keyword, style) => CORE.resolveDomestic({ uploadDate: '2026-12-18', account: 'gj', keyword, purpose: '카페', branchFolder: '광주' }, 'ROOT', makeDrive(tree).listChildren, style || 'branch:맘스팡');
  const r = run('12월 팝업 4차');
  assert.equal(r.status, 'ready');
  assert.deepEqual(plain(r.segments.slice(-2).map(s => s.name)), ['맘스팡', '261218_gj_광주 팝업 4차']);
  const n = run('12월 팝업 5차');
  assert.equal(n.status, 'create');
  assert.deepEqual(plain(n.segments.slice(-2).map(s => s.name + ':' + s.status)), ['맘스팡:exists', '261218_gj_12월 팝업 5차:new']);
});
