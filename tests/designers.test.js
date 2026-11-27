// 디자이너 선택: 팀장님처럼 시트에 배정이 없는 사람도 다른 디자이너의 목록을 볼 수 있게
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadCore, sheetValues } = require('./fixtures');
const CORE = loadCore();

test('시트 P열의 디자이너 이름 목록 (요청 많은 순)', () => {
  assert.deepEqual([...CORE.listDesigners(sheetValues())], ['김준우', '정왕빈']);
});

test('고른 이름 → 계정 매칭표 → 기본값 순서', () => {
  const v = sheetValues();
  const map = { 'a@daplan.com': '정왕빈' };
  assert.equal(CORE.resolveDesigner(v, '정왕빈', 'x@daplan.com', map, '김준우'), '정왕빈'); // 화면에서 고름
  assert.equal(CORE.resolveDesigner(v, '', 'A@daplan.com'.toLowerCase(), map, '김준우'), '정왕빈'); // 매칭표
  assert.equal(CORE.resolveDesigner(v, '', 'lead@daplan.com', map, '김준우'), '김준우'); // 팀장님: 기본값
});

test('시트에 없는 이름은 거절 (아무 이름이나 넣어 남의 행을 고치는 것 방지)', () => {
  assert.throws(() => CORE.resolveDesigner(sheetValues(), '없는사람', '', {}, '김준우'), /시트에 없는 디자이너/);
});

test('고른 디자이너 기준으로 목록이 바뀐다', () => {
  const v = sheetValues();
  const jung = CORE.buildTaskList(v, CORE.resolveDesigner(v, '정왕빈', '', {}, '김준우'));
  assert.deepEqual([...jung.tasks].map(t => t.branchFolder), ['청담']);
});
