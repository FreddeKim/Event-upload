/**
 * filters.js — 필터
 * 국가·브랜드·용도(채널)·이벤트·지점 칩. 탭(할 일/완료)마다 따로 이 PC에 기억.
 *
 * 화면 파일은 모듈 도구 없이 <script> 순서대로 읽힌다 (index.html). 함수는 파일끼리 공유되고, 함께 쓰는 상태는 state.js 의 S 에 있다.
 */
// 요약 칩을 누르면 필터. 같은 줄 안은 "또는", 줄끼리는 "그리고". 이 PC에 기억된다.
var FILTER_GROUPS = [
  { key: 'country', label: '국가', of: function (t) { return t.country; }, order: COUNTRY_ORDER },
  { key: 'brand', label: '브랜드', of: function (t) { return t.brand || '닥터에버스'; }, order: null },
  { key: 'purpose', label: '용도', of: function (t) { return t.purpose; }, order: ['인쇄용', '리사이징', '홈페이지', '썸네일', '블로그', '카페', '인스타', '카카오'] },
  { key: 'event', label: '이벤트', of: function (t) { return t.eventName; }, order: ['팝업', '평일한정', '첫방문', '오픈', '월이벤트'] },
  { key: 'branch', label: '지점', of: function (t) { return t.branchFolder || t.branch; }, order: null } // 건수 많은 순
];

// 탭마다 필터를 따로 기억 (할 일 탭과 완료 탭은 들어 있는 값이 달라서 섞이면 서로 지워진다)
var FILTER_STORE = { todo: 'filters', done: 'filters_done' };

var filterState = { todo: loadFilters('todo'), done: loadFilters('done') };

/** 지금 보고 있는 탭(S.view)의 필터 */
function activeFilters() { return filterState[S.view]; }

function loadFilters(tab) {
  var saved = {};
  try { saved = JSON.parse(store(FILTER_STORE[tab]) || '{}'); } catch (e) { saved = {}; }
  var f = {};
  FILTER_GROUPS.forEach(function (g) { f[g.key] = Array.isArray(saved[g.key]) ? saved[g.key] : []; });
  return f;
}

function saveFilters() { store(FILTER_STORE[S.view], JSON.stringify(activeFilters())); }

function rerender() { if (S.view === 'done') { if (S.doneData) renderDone(S.doneData); } else if (S.current) render(S.current); }

function filterCount() { return FILTER_GROUPS.reduce(function (n, g) { return n + activeFilters()[g.key].length; }, 0); }

/** except 그룹을 뺀 나머지 필터를 모두 통과하는지 (칩 숫자 계산용) */
function passes(t, except) {
  return FILTER_GROUPS.every(function (g) {
    return g.key === except || !activeFilters()[g.key].length || activeFilters()[g.key].indexOf(g.of(t)) >= 0;
  });
}

function visibleTasks(tasks) { return (tasks || []).filter(function (t) { return passes(t); }); }

function toggleFilter(group, value) {
  var arr = activeFilters()[group], i = arr.indexOf(value);
  if (i >= 0) arr.splice(i, 1); else arr.push(value);
  saveFilters();
  rerender();
}

function clearFilters() { FILTER_GROUPS.forEach(function (g) { activeFilters()[g.key] = []; }); saveFilters(); rerender(); }

/** 필터 카드 + "N건 표시 · M건 숨김 · 필터 해제" */
function filterCard(items, shownCount) {
  var fbox = items.length ? filterRows(items) : null;
  if (fbox && filterCount()) {
    var clear = el('button', { cls: 'fclear', type: 'button', text: '필터 해제' });
    clear.addEventListener('click', clearFilters);
    fbox.appendChild(el('div', { cls: 'filter-note' }, [
      el('span', { text: shownCount + '건 표시 · ' + (items.length - shownCount) + '건 숨김' }), clear]));
  }
  return fbox;
}

function filterRows(tasks) {
  // 이번 목록에 없는 값은 선택에서 정리 (예: 일본 요청을 다 끝냈는데 일본 필터가 남아 아무것도 안 보이는 일 방지)
  FILTER_GROUPS.forEach(function (g) {
    activeFilters()[g.key] = activeFilters()[g.key].filter(function (v) { return tasks.some(function (t) { return g.of(t) === v; }); });
  });
  saveFilters();
  var box = el('div', { cls: 'filters' });
  FILTER_GROUPS.forEach(function (g) {
    var all = {}, counts = {};
    tasks.forEach(function (t) {
      var v = g.of(t);
      if (!v) return; // 이벤트가 없는 업무(국내 등)
      all[v] = (all[v] || 0) + 1;
      if (passes(t, g.key)) counts[v] = (counts[v] || 0) + 1;
    });
    var values = Object.keys(all);
    if (values.length < 2 && !activeFilters()[g.key].length) return; // 고를 게 하나뿐인 줄은 생략
    values.sort(g.order
      ? function (a, b) { return (g.order.indexOf(a) + 99) % 99 - (g.order.indexOf(b) + 99) % 99; } // 순서표에 없는 값은 맨 뒤
      : function (a, b) { return (all[b] - all[a]) || a.localeCompare(b, 'ko'); });
    var chipsEl = el('div', { cls: 'fchips' });
    values.forEach(function (v) {
      var on = activeFilters()[g.key].indexOf(v) >= 0;
      var chip = el('button', { cls: 'fchip' + (on ? ' on' : !counts[v] ? ' zero' : ''), type: 'button', 'aria-pressed': String(on),
        title: on ? '필터 해제' : v + '만 보기' }, [
        g.key === 'country' ? el('i', { style: 'background:' + (SHADE[v] || 'var(--muted)') }) : null,
        v, el('b', { text: String(counts[v] || 0) })
      ]);
      chip.addEventListener('click', function () { toggleFilter(g.key, v); });
      chipsEl.appendChild(chip);
    });
    box.appendChild(el('div', { cls: 'frow' }, [el('span', { cls: 'flabel', text: g.label }), chipsEl]));
  });
  return box.children.length ? box : null;
}
