// 테스트 시트 '글로벌 입력' + 테스트 드라이브 '해외 디자인' 과 동일한 가짜 데이터
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadCore() {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'Core.gs'), 'utf8');
  const ctx = { module: { exports: {} } };
  vm.runInNewContext(src, ctx);
  return ctx.module.exports;
}

const HEADER = ['요청 일자', '업로드 일자', '채널 구분', '', '아이디', '지점', '', '키워드(시술/진료과/일반)',
  '요청사항', '팀', '담당', '컨펌 완료', '상세 기획안', '디자인파일', '디자인 수정', '디자이너', '작업완료', '작업 소요시간'];
const r = (req, up, ch, acc, br, kw, designer, url = '', done = '', min = '') =>
  [req, up, ch, '', acc, br, '', kw, '', '', '', '', '', url, '', designer, done, min];

/** 시트 값 (헤더 11행, 데이터 12~24행) */
function sheetValues() {
  const v = [];
  for (let i = 0; i < 10; i++) v.push(new Array(18).fill(''));
  v[1][0] = '글로벌 디자인 제작 요청';
  v[9][7] = '▼마케터입력항목▼';
  v.push([...HEADER]);
  v.push(
    r('2026-11-20', '2026-11-27', '인쇄용(A4)', 'drevers_jp', '13.닥터에버스 잠실', '12월 팝업 1차 일본어 인쇄용', '김준우'),          // 12
    r('2026-11-20', '2026-11-27', '인스타(해외)', 'drevers_jp', '13.닥터에버스 잠실', '12월 팝업 1차 일본어 리사이징', '김준우'),       // 13
    r('2026-11-20', '2026-11-27', '인쇄용(A4)', 'drevers_th', '24. 닥터에버스 광주상무', '12월 팝업 1차 태국어 인쇄용', '김준우'),     // 14
    r('2026-11-20', '2026-11-27', '인스타(해외)', 'drevers_th', '24. 닥터에버스 광주상무', '12월 팝업 1차 태국어 리사이징', '김준우', 'https://x', 'O', '15'), // 15
    r('2026-11-20', '2026-11-27', '인쇄용(A4)', 'drevers_cn', '13.닥터에버스 잠실', '12월 팝업 1차 중국어 인쇄용', '김준우'),          // 16
    r('2026-11-20', '2026-11-27', '인스타(해외)', 'drevers_cn', '13.닥터에버스 잠실', '12월 팝업 1차 중국어 위챗', '김준우'),           // 17
    r('2026-11-20', '2026-11-27', '인스타(해외)', 'drevers_global', '13.닥터에버스 잠실', '12월 팝업 1차 영어 리사이징', '김준우'),     // 18
    r('2026-11-20', '2026-11-27', '인스타(해외)', 'drevers_tw', '13.닥터에버스 잠실', '12월 팝업 1차 대만어 (번체)리사이징', '김준우'), // 19
    r('2026-11-20', '2026-11-27', '인쇄용(A4)', 'drevers_tw', '13.닥터에버스 잠실', '12월 팝업 1차 대만어 (번체) 인쇄용', '김준우'),   // 20
    r('2026-11-20', '2026-11-27', '홈페이지(해외)', 'drevers_tw', '19.닥터에버스 강남', '12월 팝업 1차 대만어 (번체) 홈페이지', '김준우'), // 21
    r('2026-11-10', '2026-11-17', '인쇄용(A4)', 'drevers_tw', '20.닥터에버스 명동', '11월 팝업 4차 대만어 (번체) 인쇄용', '김준우'),   // 22
    r('2026-11-20', '2026-11-27', '인쇄용(A4)', 'drevers_jp', '15.닥터에버스 청담', '12월 팝업 1차 일본어 인쇄용', '정왕빈'),          // 23
    r('2026-12-20', '2026-12-28', '인스타(해외)', 'drevers_jp', '13.닥터에버스 잠실', '1월 팝업 1차 일본어 리사이징', '김준우'),        // 24
  );
  return v;
}

/** 테스트 드라이브 '해외 디자인' 구조 (2026-11-26 지점 폴더명 변경 반영) */
const TREE = {
  '2612_SNS해외': {
    '일본': { '01.월이벤트': {}, '02.팝업이벤트': { '01.팝업1차': { '잠실': { '인쇄용': {}, '리사이징': {} } } } },
    '태국': { '02.팝업이벤트': { '01.팝업 1차': { '광주상무': { '인쇄용': {}, '리사이징': {} } } } },
    '중국': { '02.팝업이벤트': { '01.팝업1차': {} } },
    '대만': { '02.팝업이벤트': { '01.팝업1차': { '잠실': { '리사이징': {} } } } },
    '영어': { '02.팝업이벤트': {} },
  },
  '2611_SNS해외': {
    '대만': { '02.팝업이벤트': { '04.팝업4차': { '명동': { '인쇄용': {}, '리사이징': {} } } } },
  },
};

/** 트리 → { rootId, listChildren(id), createFolder(parentId, name), calls } */
function makeDrive(tree = TREE) {
  const children = {};
  let seq = 0;
  function walk(node, id) {
    children[id] = Object.keys(node).map(name => {
      const cid = 'f' + (++seq);
      walk(node[name], cid);
      return { id: cid, name };
    });
  }
  walk(tree, 'ROOT');
  const drive = {
    rootId: 'ROOT',
    calls: 0,
    listChildren(id) { drive.calls++; return children[id] || []; },
    createFolder(parentId, name) {
      const cid = 'f' + (++seq);
      (children[parentId] = children[parentId] || []).push({ id: cid, name });
      children[cid] = [];
      return cid;
    },
  };
  return drive;
}

// ───────────── 1주치 리허설 데이터 (5개국 × 3지점 × 인쇄용/리사이징 = 30건 + 제외 대상) ─────────────
const WEEK_LANG = { drevers_jp: '일본어', drevers_cn: '중국어', drevers_th: '태국어', drevers_tw: '대만어 (번체)', drevers_global: '영어' };
const WEEK_BRANCHES = ['13.닥터에버스 잠실', '20.닥터에버스 명동', '24. 닥터에버스 광주상무'];

function weekSheetValues() {
  const v = sheetValues().slice(0, 11); // 헤더까지 동일
  Object.keys(WEEK_LANG).forEach(acc => {
    WEEK_BRANCHES.forEach(br => {
      const lang = WEEK_LANG[acc];
      v.push(r('2026-11-27', '2026-12-04', '인쇄용(A4)', acc, br, `12월 팝업 2차 ${lang} 인쇄용`, '김준우'));
      v.push(r('2026-11-27', '2026-12-04', '인스타(해외)', acc, br,
        `12월 팝업 2차 ${lang} ${acc === 'drevers_cn' ? '위챗' : '리사이징'}`, '김준우'));
    });
  });
  // 제외되어야 하는 행
  v.push(r('2026-11-27', '2026-12-04', '홈페이지(해외)', 'drevers_tw', '13.닥터에버스 잠실', '12월 팝업 2차 대만어 (번체) 홈페이지', '김준우'));
  v.push(r('2026-11-27', '2026-12-04', '인쇄용(A4)', 'drevers_jp', '15.닥터에버스 청담', '12월 팝업 2차 일본어 인쇄용', '정왕빈'));
  v.push(r('2026-11-20', '2026-11-27', '인쇄용(A4)', 'drevers_jp', '13.닥터에버스 잠실', '12월 팝업 1차 일본어 인쇄용', '김준우', 'https://x', 'O', '15'));
  return v;
}

/** 리허설 드라이브: 2612 국가 폴더와 1차만 있고 2차는 전부 없음 → 국가별 첫 요청이 회차·지점·용도 폴더를 만든다 */
const WEEK_TREE = {
  '2612_SNS해외': Object.fromEntries(['일본', '중국', '태국', '대만', '영어'].map(c =>
    [c, { '02.팝업이벤트': { '01.팝업1차': {} } }])),
};

module.exports = { loadCore, sheetValues, makeDrive, TREE, weekSheetValues, WEEK_TREE };
