// ZIP 풀기 (pwa/unzip.js) → 폴더째 올리기 짝짓기까지
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const UNZIP = require('../pwa/unzip.js');
const BULK = require('../pwa/bulk.js');

// 윈도우 탐색기처럼 CP949 이름을 쓰는 ZIP 을 만들기 위한 역변환표
const CP949 = {};
for (let a = 0x81; a <= 0xfe; a++) for (let b = 0x41; b <= 0xfe; b++) {
  const c = new TextDecoder('euc-kr').decode(Uint8Array.of(a, b));
  if (c.length === 1 && c !== '\ufffd') CP949[c] = [a, b];
}
const cp949 = s => Buffer.from([...s].flatMap(c => c.charCodeAt(0) < 128 ? [c.charCodeAt(0)] : CP949[c]));

function makeZip(files, comment = '') {
  const locals = [], central = [];
  let at = 0;
  for (const f of files) {
    const data = Buffer.from(f.data || ''), body = f.store ? data : zlib.deflateRawSync(data);
    const name = f.cp949 ? cp949(f.name) : Buffer.from(f.name);
    const flags = (f.utf8 ? 0x800 : 0) | (f.locked ? 1 : 0), crc = f.crc ?? zlib.crc32(data);
    const l = Buffer.alloc(30);
    l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(flags, 6); l.writeUInt16LE(f.store ? 0 : 8, 8); l.writeUInt16LE(name.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(flags, 8); c.writeUInt16LE(f.store ? 0 : 8, 10); c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(body.length, 20); c.writeUInt32LE(f.usize ?? data.length, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(at, 42);
    locals.push(l, name, body); central.push(c, name);
    at += 30 + name.length + body.length;
  }
  const dir = Buffer.concat(central), end = Buffer.alloc(22), note = Buffer.from(comment);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16); end.writeUInt16LE(note.length, 20);
  return Buffer.concat([...locals, dir, end, note]);
}
const entry = (buf, name = '1월 팝업 1차.zip', dir = '') => ({ file: new File([buf], name), path: dir + name });
const run = (files, name) => UNZIP.expand([entry(makeZip(files), name)]);

test('윈도우 기본 압축(CP949 이름)과 UTF-8 이름을 모두 읽는다', async () => {
  const r = await run([
    { name: '일본/잠실/인쇄용/이벤트_1.png', cp949: true, data: 'A'.repeat(5000) },
    { name: '중국/잠실/리사이징/2.jpg', utf8: true, data: 'BB', store: true },
    { name: '태국/광주상무/3.jpg'.normalize('NFD'), data: 'C' }, // 맥: 표시 없는 UTF-8 + 풀어쓴 한글
  ]);
  assert.deepEqual(r.map(x => x.path), ['1월 팝업 1차/일본/잠실/인쇄용/이벤트_1.png', '1월 팝업 1차/중국/잠실/리사이징/2.jpg', '1월 팝업 1차/태국/광주상무/3.jpg']);
  assert.equal(await r[0].file.text(), 'A'.repeat(5000));
  assert.equal(r[0].file.type, 'image/png');
  assert.equal(await r[1].file.text(), 'BB');
});

test('폴더 항목·맥 부속 파일은 빼고, 이미지가 아닌 파일은 이름만 남긴다', async () => {
  const r = await run([{ name: '잠실/' }, { name: '__MACOSX/잠실/._1.png' }, { name: '잠실/.DS_Store' }, { name: '잠실/원본.psd', data: 'x' }, { name: '잠실/1.png', data: 'y' }]);
  assert.deepEqual(r.map(x => x.file.name), ['원본.psd', '1.png']);
  assert.equal(BULK.groupEntries(r, []).ignored, 1);
});

test('깨진 파일·암호·ZIP이 아닌 파일은 이유와 함께 거절', async () => {
  await assert.rejects(run([{ name: '1.png', data: 'abc', crc: 1 }]), /1월 팝업 1차\.zip — 손상된 파일/);
  await assert.rejects(run([{ name: '1.png', data: 'a'.repeat(100000), usize: 10 }]), /손상된 파일/); // 적힌 크기보다 크게 풀림
  await assert.rejects(run([{ name: '1.png', data: 'abc', locked: true }]), /암호/);
  await assert.rejects(UNZIP.expand([entry(Buffer.from('not a zip'))]), /ZIP 파일이 아니거나/);
  const cut = makeZip([{ name: '1.png', data: 'abc' }]);
  await assert.rejects(UNZIP.expand([entry(cut.subarray(0, cut.length - 30))]), /ZIP 파일이 아니거나/);
});

test('ZIP 설명이 붙어 있어도, 폴더·낱장과 섞여 있어도 된다', async () => {
  const z = entry(makeZip([{ name: 'a.png', data: '1' }], '설명 PK'), '잠실.zip', '작업/');
  const plain = { file: new File(['z'], 'b.png'), path: '작업/b.png' };
  assert.deepEqual((await UNZIP.expand([plain, z])).map(x => x.path), ['작업/b.png', '작업/잠실/a.png']);
});

test('ZIP 이름의 월·차수로 1차/2차 요청을 구분해 짝짓는다', async () => {
  const T = (round, country, purpose) => ({ key: round + country + purpose, country, purpose, branch: '13.닥터에버스 잠실', branchFolder: '잠실', eventKey: 'popup', month: 1, round, yymm: '2701' });
  const tasks = [1, 2].flatMap(n => ['일본', '중국'].flatMap(c => ['인쇄용', '리사이징'].map(p => T(n, c, p))));
  const files = ['일본', '중국'].flatMap(c => ['인쇄용', '리사이징'].map(p => ({ name: `${c}/잠실/${p}/1.png`, cp949: true, data: c + p })));
  const r = BULK.groupEntries(await run(files, '1월 팝업 2차.zip'), tasks);
  assert.deepEqual(r.groups.map(g => g.key).sort(), ['2일본리사이징', '2일본인쇄용', '2중국리사이징', '2중국인쇄용']);
});
