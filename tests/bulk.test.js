// 폴더째 올리기: 로컬 폴더 경로 → 남은 요청 짝짓기
const test = require('node:test');
const assert = require('node:assert/strict');
const BULK = require('../pwa/bulk.js');

const T = (key, country, branch, purpose, eventKey) => ({ key, country, branch, branchFolder: branch.replace(/^\d+\.\s*닥터에버스\s*/, ''), purpose, eventKey,
  round: eventKey === 'popup' ? 1 : null }); // 실제 시트처럼 팝업은 차수가 있음
const tasks = [
  T('cn-jamsil-p', '중국', '3. 닥터에버스 잠실', '인쇄용', 'popup'),
  T('cn-jamsil-r', '중국', '3. 닥터에버스 잠실', '리사이징', 'popup'),
  T('cn-gangnam-p', '중국', '1. 닥터에버스 강남', '인쇄용', 'popup'),
  T('jp-jamsil-p', '일본', '3. 닥터에버스 잠실', '인쇄용', 'popup'),
  T('cn-mokdong-p1', '중국', '7. 닥터에버스 목동', '인쇄용', 'popup'),
  T('cn-mokdong-p2', '중국', '7. 닥터에버스 목동', '인쇄용', 'weekday'),
];
const f = (name) => ({ name, size: 1 });
const E = (path) => ({ file: f(path.split('/').pop()), path });
const byFolder = (r) => Object.fromEntries(r.groups.map(g => [g.folder, g]));

test('국가 폴더째: 지점/용도/images 구조를 요청별로 묶고 짝짓기', () => {
  const r = BULK.groupEntries([
    E('중국/잠실/인쇄용/images/a.jpg'), E('중국/잠실/인쇄용/images/b.jpg'),
    E('중국/잠실/리사이징/images/a.jpg'),
    E('중국/강남점/인쇄용/images/c.png'),
    E('중국/잠실/인쇄용/작업.psd'),
  ], tasks);
  const g = byFolder(r);
  assert.equal(r.ignored, 1);                       // psd 제외
  assert.equal(g['중국/잠실/인쇄용'].key, 'cn-jamsil-p'); // 국가 단서로 일본 잠실과 구분
  assert.equal(g['중국/잠실/인쇄용'].files.length, 2);
  assert.equal(g['중국/잠실/리사이징'].key, 'cn-jamsil-r');
  assert.equal(g['중국/강남점/인쇄용'].key, 'cn-gangnam-p'); // "강남점" = 강남
});

test('국가 단서가 없으면 같은 지점·용도 요청이 여럿 → 자동으로 고르지 않음', () => {
  const r = BULK.groupEntries([E('잠실/인쇄용/images/a.jpg')], tasks);
  const g = r.groups[0];
  assert.equal(g.key, null);
  assert.deepEqual([...g.candidates].sort(), ['cn-jamsil-p', 'jp-jamsil-p']);
  assert.match(g.reason, /직접 골라/);
});

test('이벤트 단서로 같은 지점의 팝업/평일 구분', () => {
  const r = BULK.groupEntries([E('중국 평일이벤트/목동/인쇄용/a.jpg'), E('중국 팝업1차/목동/인쇄용/a.jpg')], tasks);
  const g = byFolder(r);
  assert.equal(g['중국 평일이벤트/목동/인쇄용'].key, 'cn-mokdong-p2');
  assert.equal(g['중국 팝업1차/목동/인쇄용'].key, 'cn-mokdong-p1');
});

test('지점 폴더를 못 찾거나 맞는 요청이 없으면 사유와 함께 남김', () => {
  const r = BULK.groupEntries([E('기타/images/a.jpg'), E('중국/잠실/인쇄용/a.jpg'), E('태국/잠실/인쇄용/a.jpg')], tasks);
  const g = byFolder(r);
  assert.equal(g['기타/images'].key, null);
  assert.match(g['기타/images'].reason, /지점을 찾지/);
  assert.equal(g['태국/잠실/인쇄용'].key, null);
  assert.match(g['태국/잠실/인쇄용'].reason, /없습니다/);
});

test('두 폴더가 같은 요청과 맞으면 둘 다 직접 선택', () => {
  const r = BULK.groupEntries([E('중국/잠실/인쇄용/a.jpg'), E('중국_수정/잠실/인쇄/a.jpg')], tasks);
  r.groups.forEach(g => { assert.equal(g.key, null); assert.match(g.reason, /같은 요청/); });
  // 사용자가 같은 요청을 두 번 고르면 conflicts 로 잡힘
  r.groups.forEach(g => { g.key = 'cn-jamsil-p'; });
  assert.equal(BULK.conflicts(r.groups).length, 2);
});

test('images 아래 하위 폴더에 같은 이름이 있으면 하나만 (중복 업로드 방지)', () => {
  const r = BULK.groupEntries([E('중국/잠실/인쇄용/images/a.jpg'), E('중국/잠실/인쇄용/images/old/a.jpg')], tasks);
  assert.equal(r.groups[0].files.length, 1);
  assert.deepEqual([...r.groups[0].dupes], ['a.jpg']);
});

test('지점명 정규화', () => {
  assert.equal(BULK.branchKey('24. 닥터에버스 광주상무'), '광주상무');
  assert.equal(BULK.branchKey('광주 상무점'), '광주상무');
  assert.equal(BULK.purposeOfName('리사이즈'), '리사이징');
  assert.equal(BULK.purposeOfName('인쇄용(A4)'), '인쇄용');
});

test('지점 폴더 이름에 군더더기가 붙어 있어도 (국가·"점"·수정본 표시)', () => {
  const r = BULK.groupEntries([E('작업/일본 잠실점 (최종수정본)/인쇄용/a.jpg'), E('작업/중국_명동/a.jpg')],
    tasks.concat([T('cn-myeongdong-p', '중국', '20. 닥터에버스 명동', '인쇄용', 'popup')]));
  const g = byFolder(r);
  assert.equal(g['작업/일본 잠실점 (최종수정본)/인쇄용'].key, 'jp-jamsil-p');
  assert.equal(g['작업/중국_명동'].key, 'cn-myeongdong-p'); // 용도 폴더가 없어도 후보가 하나면 정함
});

// ── 파일 이름 단서: [언어]연월_지점_N월 N차) 제목_용도_번호 ──
const R = (key, country, branch, purpose, round, month = 11) =>
  Object.assign(T(key, country, branch, purpose, 'popup'), { round, month, yymm: '26' + String(month).padStart(2, '0') });
const rTasks = [
  R('en-1-r', '영어', '3. 닥터에버스 잠실', '리사이징', 1),
  R('en-2-r', '영어', '3. 닥터에버스 잠실', '리사이징', 2),
  R('tw-3-p', '대만', '3. 닥터에버스 잠실', '인쇄용', 3),
  R('cn-3-p', '중국', '3. 닥터에버스 잠실', '인쇄용', 3),
];
const EN1 = n => `[영어]2611_잠실_26년 11월 1차) 11월 이니까 10%추가할인+1회 더 드림!_SNS_${n}.jpg`;
const EN2 = n => `[영어]2611_잠실_26년 11월 2차) 다른 제목_SNS_${n}.jpg`;
const TW3 = n => `[중국번체]2611_잠실_26년 11월 3차) 혜택에 다 걸었다! 에버스 ALL-IN 세일🔥_인쇄(2열)_${n}.png`;

test('파일 이름 단서 읽기 (번체=대만, SNS=리사이징, "1회"는 차수 아님)', () => {
  const set = { '잠실': 1 };
  assert.deepEqual({ ...BULK.cluesOf(EN1(2), set, true) },
    { country: '영어', branch: '잠실', purpose: '리사이징', round: 1, month: 11, yymm: '2611', event: 'popup' });
  const tw = BULK.cluesOf(TW3(1), set, true);
  assert.equal(tw.country, '대만'); assert.equal(tw.purpose, '인쇄용'); assert.equal(tw.round, 3);
});

test('폴더 이름에 차수가 없어도 파일 이름으로 1차·2차 구분', () => {
  const r = BULK.groupEntries([E('작업/잠실/' + EN1(1)), E('작업/잠실/' + EN1(2)), E('작업/잠실/' + EN2(1))], rTasks);
  const keys = r.groups.map(g => [g.key, g.files.length]).sort();
  assert.deepEqual(keys, [['en-1-r', 2], ['en-2-r', 1]]);  // 한 폴더 → 두 요청으로 나뉨
});

test('평평한 폴더 하나에 여러 국가·차수 파일이 섞여 있어도 파일별로 짝', () => {
  const r = BULK.groupEntries([E('이번주/' + EN1(1)), E('이번주/' + TW3(1)), E('이번주/' + TW3(2))], rTasks);
  const got = Object.fromEntries(r.groups.map(g => [g.key, g.files.length]));
  assert.deepEqual(got, { 'en-1-r': 1, 'tw-3-p': 2 });       // 번체 → 대만 (중국 요청과 구분)
});

test('폴더(인쇄용)와 파일 이름(SNS)이 다르면 자동 선택하지 않음', () => {
  const r = BULK.groupEntries([E('작업/잠실/인쇄용/' + EN1(1))], rTasks);
  assert.equal(r.groups[0].key, null);
  assert.match(r.groups[0].reason, /용도.*다릅니다/);
});

test('화면 스크립트 문법 검사 (배포 전에 깨진 파일을 잡기)', () => {
  const fs = require('node:fs'), path = require('node:path');
  const files = ['bulk.js', 'unzip.js', 'bridge-client.js', 'sw.js'].concat(fs.readdirSync(path.join(__dirname, '..', 'pwa', 'js')).filter(f => f.endsWith('.js')).map(f => 'js/' + f));
  for (const f of files) {
    const src = fs.readFileSync(path.join(__dirname, '..', 'pwa', f), 'utf8');
    assert.doesNotThrow(() => new Function(src), f);
  }
});

// ── 요청 줄 위에 지점 폴더째 놓기: 같은 지점·차수의 인쇄용/리사이징으로 나눔 ──
test('잠실 인쇄용 줄에 "잠실" 폴더(인쇄용+리사이징) → 두 요청으로 나눔', () => {
  const sib = [R('cn-2-p', '중국', '3. 닥터에버스 잠실', '인쇄용', 2, 12), R('cn-2-r', '중국', '3. 닥터에버스 잠실', '리사이징', 2, 12)];
  const row = sib[0];
  const base = { country: '중국', branch: '잠실', purpose: '인쇄용', event: 'popup', round: 2, month: 12, yymm: '2612' };
  const r = BULK.groupEntries([E('잠실/인쇄용/a.png'), E('잠실/인쇄용/b.png'), E('잠실/리사이징/images/c.jpg'), E('잠실/메모.txt')], sib, base);
  const got = Object.fromEntries(r.groups.map(g => [g.key, g.files.length]));
  assert.deepEqual(got, { 'cn-2-p': 2, 'cn-2-r': 1 });
  assert.equal(r.ignored, 1);
  assert.ok(r.groups.every(g => g.ownPurpose)); // 이름에서 용도를 읽었음 → 화면은 확인 표로
  // 하위 폴더 없이 이미지만 → 용도는 놓은 줄 것으로 (화면은 기존처럼 그 요청 서랍)
  const flat = BULK.groupEntries([E('잠실/a.png')], sib, base);
  assert.equal(flat.groups[0].ownPurpose, null);
  assert.equal(flat.groups[0].key, row.key);
});

test('줄 위에 놓았는데 파일 이름의 국가가 다르면 자동 선택 안 함', () => {
  const sib = [R('cn-2-r', '중국', '3. 닥터에버스 잠실', '리사이징', 2, 12)];
  const base = { country: '중국', branch: '잠실', purpose: '리사이징', event: 'popup', round: 2, month: 12, yymm: '2612' };
  const r = BULK.groupEntries([E('잠실/[영어]2612_잠실_26년 12월 2차) 제목_SNS_1.jpg')], sib, base);
  assert.equal(r.groups[0].key, null);
});
