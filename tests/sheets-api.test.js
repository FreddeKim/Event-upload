// Code.gs readSheet_ : Sheets API 로 읽어도 행·열 위치가 예전 방식과 같다
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { loadCore, sheetValues } = require('./fixtures');

const CORE = loadCore();
const cfg = { SHEET_ID: 'S', SHEET_TAB: "글로벌'입력" };
const trim = rows => { // API 처럼 행 끝의 빈 칸과 맨 끝 빈 행을 뺌
  const out = rows.map(r => { const c = [...r]; while (c.length && c[c.length - 1] === '') c.pop(); return c; });
  while (out.length && !out[out.length - 1].length) out.pop();
  return out;
};
function load(globals) {
  const ctx = vm.createContext({ CORE, ...globals });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'Code.gs'), 'utf8'), ctx);
  return ctx;
}
const api = (rows, cols, calls = []) => ({ Spreadsheets: {
  get: () => ({ sheets: [{ properties: { sheetId: 7, title: '다른 탭', gridProperties: { columnCount: 3 } } },
    { properties: { sheetId: 42, title: cfg.SHEET_TAB, gridProperties: { columnCount: cols } } }] }),
  Values: { batchGet: (id, o) => { calls.push([...o.ranges.map(String), o.valueRenderOption]); return { valueRanges: o.ranges.map(() => (rows ? { values: rows } : {})) }; } } } });

test('API 응답으로 만든 업무 목록이 예전 방식과 같다', () => {
  const full = sheetValues(), calls = [];
  const r = load({ Sheets: api(trim(full), full[0].length, calls) }).readSheet_(cfg);
  assert.equal(r.gid, 42);
  assert.equal(calls[0][0], "'글로벌''입력'!A:" + String.fromCharCode(64 + full[0].length));
  assert.equal(calls[0][1], 'FORMATTED_VALUE');
  const who = CORE.listDesigners(full)[0], name = who.name || who;
  assert.equal(JSON.stringify(CORE.buildTaskList(r.values, name)), JSON.stringify(CORE.buildTaskList(full, name)));
});

test('열이 많으면 Z열까지만, 빈 시트·없는 탭도 처리', () => {
  const calls = [];
  const ctx = load({ Sheets: api(null, 60, calls) });
  assert.equal(ctx.readSheet_(cfg).values.length, 0);
  assert.match(calls[0][0], /!A:Z$/);
  assert.throws(() => ctx.readSheet_({ SHEET_ID: 'S', SHEET_TAB: '없음' }), /시트 탭을 찾을 수 없습니다/);
});

test('여러 탭을 한 번에 읽고, 둘째 탭이 없으면 null', () => {
  const calls = [];
  const r = load({ Sheets: api([['a']], 5, calls) }).readTabs_(cfg, [cfg.SHEET_TAB, '없음', '다른 탭']);
  assert.equal(calls.length, 1);
  assert.deepEqual([r[0].gid, r[1], r[2].gid, r[0].values[0].length, r[2].values[0].length], [42, null, 7, 5, 3].map(x => x));
});

test('고급 서비스가 꺼져 있으면 예전 방식으로 읽는다', () => {
  const sheet = { getSheetId: () => 5, getDataRange: () => ({ getDisplayValues: () => [['a']] }) };
  const r = load({ SpreadsheetApp: { openById: () => ({ getSheetByName: () => sheet }) } }).readSheet_(cfg);
  assert.equal(r.gid, 5);
  assert.equal(r.values[0][0], 'a');
});
