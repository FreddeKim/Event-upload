/**
 * app.js — 팝업 업로드 PWA 화면
 *
 * 서버 기능은 연결 다리(bridge-client.js → Apps Script Bridge.html)로 부르고,
 * 이미지는 받은 토큰으로 Drive API 에 직접 올린다. 화면 로직은 src/Index.html 과 같은 흐름이다.
 *
 * 업로드를 편하게 하는 세 가지
 *  ① 목록의 요청 행 위에 이미지를 바로 놓기 → 그 요청이 파일이 담긴 채 열림
 *  ② 업로드 서랍이 열려 있으면 창 어디에 놓아도 받음
 *  ③ 탐색기 우클릭 → 연결 프로그램 → 팝업 업로드 (File Handling) → 어느 요청에 올릴지 고르기
 */
// 서버(Code.gs·Core.gs) 버전과 같아야 한다 — tests/version.test.js 가 검사
var CLIENT_VERSION = '2026.12.01-1';
var DRIVE_UPLOAD_URL = 'https://www.googleapis.com/upload/drive/v3/files';
var PARALLEL = 3;
var ALLOWED = /\.(jpe?g|png)$/i;
var COUNTRY_ORDER = ['일본', '중국', '태국', '대만', '영어'];
var SHADE = { '일본': 'var(--sh-jp)', '중국': 'var(--sh-cn)', '태국': 'var(--sh-th)', '대만': 'var(--sh-tw)', '영어': 'var(--sh-en)' };
var LOCAL_ORIGIN = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/;
// 팀원이 링크만 받아 바로 쓰도록 웹앱 주소를 기본값으로 둔다 (회사 계정 로그인이 있어야만 열리므로 주소가 공개돼도 안전).
// 연결 설정에서 다른 주소로 바꾸면 그 주소가 우선한다.
var DEFAULT_EXEC_URL = 'https://script.google.com/a/macros/daplan.com/s/AKfycbwCUJFOFNNDq1FGXGhw1nEXbLAhQ8TAxG0NSgMI0FOeM5fAafbUQPtwCJVLP-shDTJC/exec';
// 누구의 요청을 볼지 (빈 값 = 서버가 내 계정 기준으로 정함). 팀장님처럼 배정이 없는 사람은 화면에서 고른다
var chosenDesigner = '';

// ───────────────────────── 공통 ─────────────────────────
function $(id) { return document.getElementById(id); }
function el(tag, props, children) {
  var n = document.createElement(tag);
  if (props) Object.keys(props).forEach(function (k) {
    if (k === 'text') n.textContent = props[k];
    else if (k === 'cls') n.className = props[k];
    else if (k === 'style') n.style.cssText = props[k];
    else n.setAttribute(k, props[k]);
  });
  (children || []).forEach(function (c) { if (c) n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
  return n;
}
function fmtSize(b) {
  if (b < 1024 * 1024) return Math.max(1, Math.round(b / 1024)) + ' KB';
  return (b / 1024 / 1024).toFixed(1) + ' MB';
}
function shortDate(s) { var m = /(\d{4})\D+(\d{1,2})\D+(\d{1,2})/.exec(s || ''); return m ? m[2].padStart(2, '0') + '.' + m[3].padStart(2, '0') : s; }
function store(k, v) { try { if (v === undefined) return localStorage.getItem(k) || ''; localStorage.setItem(k, v); } catch (e) { return ''; } }

// ───────────────────────── 연결 ─────────────────────────
var bridge = null;

function call(fn) {
  var args = Array.prototype.slice.call(arguments, 1);
  if (!bridge) return Promise.reject(new Error('서버에 연결되어 있지 않습니다 — 연결 설정을 확인해 주세요.'));
  return bridge.call.apply(bridge, [fn].concat(args));
}

function connect() {
  var url = store('execUrl') || DEFAULT_EXEC_URL;
  if (!url) return showSetup();
  setState('회사 계정으로 연결하는 중…');
  if (bridge && bridge.frame) bridge.frame.remove();
  bridge = null;
  var local = /^http:\/\/(127\.0\.0\.1|localhost)/.test(url);
  PopupBridge.connect(url, local ? { allowOrigin: LOCAL_ORIGIN } : {})
    .then(function (b) { bridge = b; $('refresh').disabled = false; return checkAccount().then(load); })
    .catch(function (e) {
      if (e.frame) e.frame.remove();
      setAccount({ state: 'fail', error: e.message });
      showSetup(e.code === 'TIMEOUT'
        ? '서버가 응답하지 않습니다. 웹앱을 새 버전으로 배포했는지, 크롬에 회사 계정(@daplan.com)으로 로그인되어 있는지 확인해 주세요.'
        : e.message);
    });
}

// ───────────────────────── 로그인 상태 ─────────────────────────
// 로그인·로그아웃은 크롬의 구글 계정이 담당한다. 앱은 "지금 어떤 계정으로 연결됐는지"를 확인해 보여줄 뿐.
//  - 연결 직후, 메뉴의 "다시 확인", 창으로 돌아올 때(5분 넘게 지났으면) apiWhoAmI 로 확인
//  - 실패(로그아웃·세션 만료) → 빨간 줄 + 다시 연결, 회사 계정 아님 → 주황 줄, 계정이 바뀜 → 목록 다시 불러오기
var COMPANY_DOMAIN = /(^|\.)daplan\.com$/;
var RECHECK_MS = 5 * 60 * 1000;
var account = { state: 'checking', email: '', checkedAt: null, error: '' };

function setAccount(patch) {
  Object.keys(patch).forEach(function (k) { account[k] = patch[k]; });
  renderAccount();
}

function renderAccount() {
  var a = account;
  $('acctDot').className = 'dot ' + a.state;
  $('acctName').textContent = a.email || (a.state === 'fail' ? '로그인 확인 필요' : '연결 중');
  $('acct').title = a.email ? a.email + ' 계정으로 연결됨' : '';
  $('menuEmail').textContent = a.email || (a.state === 'fail' ? '연결되지 않음' : '확인 중…');
  var time = a.checkedAt ? a.checkedAt.toTimeString().slice(0, 5) + ' 확인' : '';
  $('menuState').textContent = {
    ok: '회사 계정으로 연결됨 · ' + time,
    warn: '회사 계정(@daplan.com)이 아닙니다 · ' + time,
    fail: '로그인이 풀렸거나 서버에 연결할 수 없습니다',
    checking: '확인하는 중…'
  }[a.state] || '';

  var bar = $('authBar');
  bar.innerHTML = '';
  if (a.state === 'fail' && bridge) {
    var again = el('button', { cls: 'btn', type: 'button', text: '다시 연결' });
    again.addEventListener('click', connect);
    bar.appendChild(el('div', { cls: 'notice-bar fail' }, [
      el('span', { text: '회사 계정 로그인이 풀렸거나 서버에 연결할 수 없습니다. 크롬에서 구글에 다시 로그인한 뒤 다시 연결해 주세요.' }), again]));
  } else if (a.state === 'warn') {
    bar.appendChild(el('div', { cls: 'notice-bar warn' }, [
      el('span', { text: a.email + ' 은(는) 회사 계정이 아닙니다. 회사 계정(@daplan.com)으로 로그인된 크롬 프로필에서 앱을 열어 주세요.' })]));
  }
}

/** apiWhoAmI 로 현재 계정 확인. 응답이 없으면(세션 만료 등) 15초 뒤 실패로 본다 */
function checkAccount() {
  if (!bridge) return Promise.resolve();
  setAccount({ state: 'checking' });
  var timeout = new Promise(function (_, rej) { setTimeout(function () { rej(new Error('응답 없음')); }, 15000); });
  return Promise.race([call('apiWhoAmI'), timeout])
    .then(function (me) {
      var prev = account.email;
      setAccount({ email: me.email || '', state: COMPANY_DOMAIN.test(me.domain || '') ? 'ok' : 'warn', checkedAt: new Date(), error: '' });
      if (prev && me.email && prev !== me.email && current) load(); // 다른 계정으로 바뀌었으면 목록도 새로
    })
    .catch(function (e) { setAccount({ state: 'fail', error: e.message, checkedAt: new Date() }); });
}

function toggleMenu(open) {
  var m = $('acctMenu');
  open = open === undefined ? m.hidden : open;
  m.hidden = !open;
  $('acct').setAttribute('aria-expanded', String(open));
}

function showSetup(error) {
  $('lead').innerHTML = '';
  $('problems').hidden = true;
  var input = el('input', { type: 'url', id: 'execInput', placeholder: 'https://script.google.com/a/macros/…/exec' });
  input.value = store('execUrl') || DEFAULT_EXEC_URL;
  var btn = el('button', { cls: 'btn primary', type: 'button', text: '연결' });
  btn.addEventListener('click', function () {
    var v = input.value.trim();
    if (!/^https:\/\/script\.google\.com\/.+\/exec$/.test(v) && !/^http:\/\/(127\.0\.0\.1|localhost):\d+\/exec$/.test(v)) {
      input.focus(); input.setCustomValidity('…/exec 로 끝나는 웹앱 주소를 넣어 주세요'); input.reportValidity(); return;
    }
    store('execUrl', v);
    connect();
  });
  input.addEventListener('input', function () { input.setCustomValidity(''); });
  input.addEventListener('keydown', function (e) { if (e.key === 'Enter') btn.click(); });
  var box = el('div', { cls: 'setup' }, [
    el('h2', { text: '서버 연결' }),
    el('p', { text: 'Apps Script 배포 관리에 있는 웹앱 주소를 붙여넣어 주세요. 이 PC의 이 앱에만 저장됩니다.' }),
    el('label', { for: 'execInput', text: '웹앱 주소' }),
    el('div', { cls: 'row' }, [input, btn]),
    error ? el('div', { cls: 'err', text: error }) : null,
    // 처음 쓰는 계정은 Apps Script 권한 승인이 필요한데, 숨은 창 안에서는 승인 화면을 띄울 수 없다 → 새 탭에서 한 번 승인
    error && input.value ? el('p', { style: 'margin:12px 0 0;font-size:13px' }, [
      '처음 사용하는 계정이라면 ',
      el('a', { href: input.value, target: '_blank', rel: 'noopener', text: '웹앱을 새 탭에서 열어', style: 'color:var(--rose);font-weight:700' }),
      ' 로그인과 권한 승인을 한 번 마친 뒤 다시 연결해 주세요.'
    ]) : null
  ]);
  var list = $('list');
  list.innerHTML = '';
  list.appendChild(box);
  input.focus();
}

// ───────────────────────── 목록 ─────────────────────────
var current = null;

function setState(msg, isError) {
  var list = $('list');
  list.innerHTML = '';
  list.appendChild(el('div', { cls: 'state' + (isError ? ' error' : ''), text: msg }));
}

function load() {
  $('refresh').disabled = true;
  if (!current) setState('협업 시트와 드라이브 폴더를 확인하는 중…');
  return call('apiGetTasks', chosenDesigner)
    .then(function (r) {
      $('refresh').disabled = false; current = r; render(r);
      if (panel && panel.completed) pickNext();
    })
    .catch(function (e) {
      $('refresh').disabled = false; setState('불러오지 못했습니다: ' + e.message, true);
      if (panel && panel.completed) { panel.nextError = e.message; renderPanel(); }
    });
}

function renderVersion(v) {
  $('ver').textContent = 'v' + CLIENT_VERSION;
  var box = $('verWarn');
  box.innerHTML = '';
  var code = v && v.code, core = v && v.core;
  if (code === CLIENT_VERSION && core === CLIENT_VERSION) return;
  var show = function (x) { return x || '이전 버전'; };
  box.appendChild(el('div', { cls: 'notice-bar warn', text:
    '앱과 서버 파일의 버전이 다릅니다. 앱 ' + CLIENT_VERSION + ', Code.gs ' + show(code) + ', Core.gs ' + show(core) +
    '. 서버 파일을 모두 최신으로 붙여넣고 새 버전으로 배포해 주세요.' }));
}

// ───────────────────────── 필터 (국가 · 용도 · 이벤트 · 지점) ─────────────────────────
// 요약 칩을 누르면 필터. 같은 줄 안은 "또는", 줄끼리는 "그리고". 이 PC에 기억된다.
var FILTER_GROUPS = [
  { key: 'country', label: '국가', of: function (t) { return t.country; }, order: COUNTRY_ORDER },
  { key: 'purpose', label: '용도', of: function (t) { return t.purpose; }, order: ['인쇄용', '리사이징'] },
  { key: 'event', label: '이벤트', of: function (t) { return t.eventName; }, order: ['팝업', '평일한정', '첫방문', '오픈', '월이벤트'] },
  { key: 'branch', label: '지점', of: function (t) { return t.branchFolder || t.branch; }, order: null } // 건수 많은 순
];
// 탭마다 필터를 따로 기억 (할 일 탭과 완료 탭은 들어 있는 값이 달라서 섞이면 서로 지워진다)
var FILTER_STORE = { todo: 'filters', done: 'filters_done' };
var filterState = { todo: loadFilters('todo'), done: loadFilters('done') };
var view = 'todo';                 // 'todo' | 'done'
var filters = filterState.todo;    // 지금 보고 있는 탭의 필터

function loadFilters(tab) {
  var saved = {};
  try { saved = JSON.parse(store(FILTER_STORE[tab]) || '{}'); } catch (e) { saved = {}; }
  var f = {};
  FILTER_GROUPS.forEach(function (g) { f[g.key] = Array.isArray(saved[g.key]) ? saved[g.key] : []; });
  return f;
}
function saveFilters() { store(FILTER_STORE[view], JSON.stringify(filters)); }
function rerender() { if (view === 'done') { if (doneData) renderDone(doneData); } else if (current) render(current); }
function filterCount() { return FILTER_GROUPS.reduce(function (n, g) { return n + filters[g.key].length; }, 0); }

/** except 그룹을 뺀 나머지 필터를 모두 통과하는지 (칩 숫자 계산용) */
function passes(t, except) {
  return FILTER_GROUPS.every(function (g) {
    return g.key === except || !filters[g.key].length || filters[g.key].indexOf(g.of(t)) >= 0;
  });
}
function visibleTasks(tasks) { return (tasks || []).filter(function (t) { return passes(t); }); }

function toggleFilter(group, value) {
  var arr = filters[group], i = arr.indexOf(value);
  if (i >= 0) arr.splice(i, 1); else arr.push(value);
  saveFilters();
  rerender();
}
function clearFilters() { FILTER_GROUPS.forEach(function (g) { filters[g.key] = []; }); saveFilters(); rerender(); }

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
    filters[g.key] = filters[g.key].filter(function (v) { return tasks.some(function (t) { return g.of(t) === v; }); });
  });
  saveFilters();
  var box = el('div', { cls: 'filters' });
  FILTER_GROUPS.forEach(function (g) {
    var all = {}, counts = {};
    tasks.forEach(function (t) {
      var v = g.of(t);
      all[v] = (all[v] || 0) + 1;
      if (passes(t, g.key)) counts[v] = (counts[v] || 0) + 1;
    });
    var values = Object.keys(all);
    if (values.length < 2 && !filters[g.key].length) return; // 고를 게 하나뿐인 줄은 생략
    values.sort(g.order
      ? function (a, b) { return g.order.indexOf(a) - g.order.indexOf(b); }
      : function (a, b) { return (all[b] - all[a]) || a.localeCompare(b, 'ko'); });
    var chipsEl = el('div', { cls: 'fchips' });
    values.forEach(function (v) {
      var on = filters[g.key].indexOf(v) >= 0;
      var chip = el('button', { cls: 'fchip' + (on ? ' on' : !counts[v] ? ' zero' : ''), type: 'button', 'aria-pressed': String(on),
        title: on ? '필터 해제' : v + '만 보기' }, [
        g.key === 'country' ? el('i', { style: 'background:' + SHADE[v] }) : null,
        v, el('b', { text: String(counts[v] || 0) })
      ]);
      chip.addEventListener('click', function () { toggleFilter(g.key, v); });
      chipsEl.appendChild(chip);
    });
    box.appendChild(el('div', { cls: 'frow' }, [el('span', { cls: 'flabel', text: g.label }), chipsEl]));
  });
  return box.children.length ? box : null;
}

/**
 * 디자이너 선택: 시트 P열에 있는 이름 중에서. 바꾸면 할 일·완료 목록이 그 사람 기준으로 바뀐다.
 * (업로드·완료 처리도 고른 디자이너의 요청에 대해서만 — 서버가 시트에 있는 이름인지 다시 확인)
 */
function designerPicker(r) {
  var names = (r.designers || []).slice();
  if (names.indexOf(r.designer) < 0) names.unshift(r.designer);
  var sel = el('select', { cls: 'designer-sel', 'aria-label': '디자이너 선택', title: '누구의 요청을 볼지 고르기' });
  names.forEach(function (n) {
    var o = el('option', { value: n, text: n + ' 디자이너' });
    if (n === r.designer) o.selected = true;
    sel.appendChild(o);
  });
  sel.addEventListener('change', function () {
    // 완료 처리 전인 서랍이 있으면 디자이너를 바꾸지 않음 (한 번 막고 안내)
    if (!closePanel()) { sel.value = r.designer; return; }
    chosenDesigner = sel.value;
    store('designer', chosenDesigner);
    current = null; doneData = null; doneStale = true;
    $('doneCount').textContent = '';
    load();
  });
  return sel;
}

/** 협업 시트 열기 — 작업 중 시선이 머무는 요약 줄에 둔다 (상단 구석의 흐린 링크는 잘 안 보였음) */
function sheetButton(url) {
  if (!url) return null;
  var icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.setAttribute('viewBox', '0 0 16 16'); icon.setAttribute('width', '15'); icon.setAttribute('height', '15'); icon.setAttribute('aria-hidden', 'true');
  icon.innerHTML = '<rect x="1.5" y="1.5" width="13" height="13" rx="2.5" fill="#188038"/>' +
    '<path d="M4 6h8M4 9h8M4 12h8M7.5 6v6" stroke="#fff" stroke-width="1.2" fill="none"/>';
  return el('a', { cls: 'sheet-btn', href: url, target: '_blank', rel: 'noopener', title: '협업 시트를 새 탭에서 열기' }, [icon, '협업 시트 열기']);
}

function render(r) {
  renderVersion(r.versions);
  $('who').textContent = r.designer + ' 디자이너';
  $('todoCount').textContent = r.tasks.length;
  if (view !== 'todo') return; // 완료 탭을 보고 있으면 목록은 그리지 않음 (탭으로 돌아올 때 그림)

  var shown = visibleTasks(r.tasks);

  // 요약 + 필터
  var ex = r.excluded;
  var h1 = el('h1');
  h1.appendChild(document.createTextNode(r.tasks.length ? '남은 요청 ' : '남은 요청이 없습니다'));
  if (r.tasks.length) { h1.appendChild(el('b', { text: String(r.tasks.length) })); h1.appendChild(document.createTextNode('건')); }
  var head = el('div', { cls: 'lead' }, [h1, designerPicker(r), sheetButton(r.sheetUrl),
    el('span', { cls: 'meta', text: '제외: 완료 ' + ex.done + ', 홈페이지 ' + ex.homepage + ', 다른 디자이너 ' + ex.otherDesigner + ' (' + r.loadedAt + ' 기준)' })]);
  var lead = $('lead');
  lead.innerHTML = '';
  lead.appendChild(head);
  var fbox = filterCard(r.tasks, shown.length);
  if (fbox) lead.appendChild(fbox);

  // 목록
  var list = $('list');
  list.innerHTML = '';
  if (!r.tasks.length) {
    list.appendChild(el('div', { cls: 'state', text: '이번 주 요청을 모두 끝냈습니다. 새 요청이 들어오면 새로고침해 주세요.' }));
  } else if (!shown.length) {
    list.appendChild(el('div', { cls: 'state', text: '필터에 맞는 요청이 없습니다. 위의 칩을 다시 눌러 필터를 풀어 주세요.' }));
  } else {
    var ul = el('ul', { cls: 'reqs' });
    shown.forEach(function (t) { ul.appendChild(rowEl(t)); });
    list.appendChild(ul);
  }
  var st = { create: 0, ambiguous: 0 };
  shown.forEach(function (t) { if (st[t.resolved.status] !== undefined) st[t.resolved.status]++; });
  if (st.create || st.ambiguous) {
    list.appendChild(el('p', { cls: 'list-note', text:
      (st.create ? st.create + '건은 업로드할 때 폴더를 새로 만듭니다.' : '') +
      (st.ambiguous ? ' ' + st.ambiguous + '건은 중복 폴더 때문에 업로드할 수 없습니다.' : '') }));
  }
  markActive();

  var pl = $('problemList');
  pl.innerHTML = '';
  $('problems').hidden = !r.problems.length;
  r.problems.forEach(function (t) {
    pl.appendChild(el('div', { cls: 'problem', text: t.row + '행 ' + (t.account || '-') + ' / ' + (t.branch || '-') + ' / ' + (t.keyword || '-') + ': ' + t.issues.join(', ') }));
  });
}

function rowEl(t) {
  var li = el('li', { cls: 'req', 'data-key': t.key, tabindex: '0', style: '--shade:' + SHADE[t.country], title: t.uploadDate + ' 업로드' }, [
    el('div', null, [el('span', { cls: 'date', text: shortDate(t.uploadDate) }), el('span', { cls: 'country', text: t.country })]),
    el('div', { style: 'min-width:0' }, [
      el('div', { cls: 'title' }, [
        el('span', { cls: 'branch', text: t.branchFolder || t.branch }),
        el('span', { cls: 'purpose' + (t.purpose === '인쇄용' ? ' print' : ''), text: t.purpose }),
        el('span', { cls: 'event ev-' + t.eventKey, text: t.eventLabel.replace(/^\d+월 /, '') }) // "팝업 1차", "첫방문"
      ]),
      el('div', { cls: 'kw', text: t.keyword })
    ]),
    el('div', { cls: 'where' }, [statusBadge(t.resolved), pathCell(t.resolved, 'div', true)])
  ]);
  li.addEventListener('click', function (e) {
    if (e.target.closest('a')) return;
    openPanel(t, takePicked());
  });
  li.addEventListener('keydown', function (e) { if (e.key === 'Enter' && e.target === li) openPanel(t, takePicked()); });
  return li;
}

// ───────────────────────── 완료 탭 ─────────────────────────
// 최근 doneDays 일(업로드일 기준) 안에 내가 완료한 요청. 처음 탭을 열 때·완료 처리 뒤에만 불러온다.
var DONE_STEP = 30;
var doneDays = DONE_STEP, doneData = null, doneStale = true;

function fmtMinutes(m) {
  if (!m) return '0분';
  var h = Math.floor(m / 60), mm = m % 60;
  return (h ? h + '시간' : '') + (h && mm ? ' ' : '') + (mm || !h ? mm + '분' : '');
}

function loadDone() {
  $('refresh').disabled = true;
  return call('apiGetCompleted', doneDays, chosenDesigner)
    .then(function (d) {
      $('refresh').disabled = false;
      doneData = d; doneStale = false;
      $('doneCount').textContent = d.items.length;
      if (view === 'done') renderDone(d);
    })
    .catch(function (e) {
      $('refresh').disabled = false;
      if (view === 'done') setState('완료 내역을 불러오지 못했습니다: ' + e.message, true);
    });
}

// 완료 탭 검색 — 메신저로 "잠실 인쇄용 수정해 주세요"가 오면 바로 찾게 (지점·키워드·국가·용도·이벤트)
var doneQuery = '';
function matchQuery(x) {
  // 띄어 쓴 단어마다 따로 찾고 모두 들어 있어야 (예: "잠실 인쇄" → 잠실 AND 인쇄)
  var terms = doneQuery.trim().toLowerCase().split(/\s+/).filter(String);
  if (!terms.length) return true;
  var hay = [x.branch, x.branchFolder, x.keyword, x.country, x.purpose, x.eventName].join(' ').replace(/\s+/g, '').toLowerCase();
  return terms.every(function (t) { return hay.indexOf(t) >= 0; });
}

function renderDone(d) {
  var shown = visibleTasks(d.items);
  var mins = shown.reduce(function (s, x) { return s + (x.minutes || 0); }, 0);
  var h1 = el('h1');
  h1.appendChild(document.createTextNode('최근 ' + d.days + '일 완료 '));
  h1.appendChild(el('b', { text: String(d.items.length) }));
  h1.appendChild(document.createTextNode('건'));
  var lead = $('lead');
  lead.innerHTML = '';
  lead.appendChild(el('div', { cls: 'lead' }, [h1, current ? sheetButton(current.sheetUrl) : null,
    el('span', { cls: 'meta', text: (current ? current.designer + ' 디자이너 · ' : '') + '업로드일 ' + (d.since || '') + ' 이후 · 소요시간 합계 ' + fmtMinutes(mins) + (filterCount() ? ' (필터 기준)' : '') })]));
  var fbox = filterCard(d.items, shown.length);
  if (fbox) lead.appendChild(fbox);

  // 검색창은 다시 그리지 않고 목록만 갱신 (입력 중 커서가 사라지지 않게)
  var search = el('input', { type: 'search', cls: 'done-search', placeholder: '지점·키워드로 찾기 (예: 잠실 인쇄)', 'aria-label': '완료 요청 검색' });
  search.value = doneQuery;
  search.addEventListener('input', function () { doneQuery = search.value; renderDoneList(d); });
  lead.appendChild(el('div', { cls: 'done-tools' }, [search,
    el('span', { cls: 'hint', text: '수정 요청이 오면 요청을 누르거나 수정본을 끌어다 놓으세요. 같은 이름은 새 버전으로 교체됩니다.' })]));
  renderDoneList(d);
  $('problems').hidden = true;
}

function renderDoneList(d) {
  var shown = visibleTasks(d.items).filter(matchQuery);
  var list = $('list');
  list.innerHTML = '';
  if (!d.items.length) {
    list.appendChild(el('div', { cls: 'state', text: '최근 ' + d.days + '일 동안 완료한 요청이 없습니다.' }));
  } else if (!shown.length) {
    list.appendChild(el('div', { cls: 'state', text: doneQuery ? '"' + doneQuery + '"에 맞는 완료 요청이 없습니다. 더 오래된 요청이면 아래 [더 보기]를 눌러 주세요.'
      : '필터에 맞는 완료 요청이 없습니다. 위의 칩을 다시 눌러 필터를 풀어 주세요.' }));
  } else {
    var ul = el('ul', { cls: 'reqs' });
    shown.forEach(function (x) { ul.appendChild(doneRowEl(x)); });
    list.appendChild(ul);
  }
  var more = el('button', { cls: 'btn', type: 'button', text: DONE_STEP + '일 더 보기' });
  more.addEventListener('click', function () { doneDays += DONE_STEP; more.disabled = true; more.textContent = '불러오는 중…'; loadDone(); });
  list.appendChild(el('div', { cls: 'more-row' }, [more]));
  markActive();
}

function doneRowEl(x) {
  var hasFolder = !!folderIdOf(x);
  var link = hasFolder
    ? el('a', { cls: 'open-folder', href: x.designFile, target: '_blank', rel: 'noopener', text: '폴더 열기' })
    : el('span', { cls: 'path', text: '폴더 링크 없음' });
  var li = el('li', { cls: 'req drow' + (hasFolder ? '' : ' no-folder'), 'data-key': x.key, tabindex: hasFolder ? '0' : '-1',
    style: '--shade:' + SHADE[x.country], title: hasFolder ? '눌러서 수정본 올리기 (이미지를 끌어다 놓아도 됨)' : 'N열에 폴더 링크가 없어 수정본을 올릴 수 없습니다' }, [
    el('div', null, [el('span', { cls: 'date', text: shortDate(x.uploadDate) }), el('span', { cls: 'country', text: x.country })]),
    el('div', { style: 'min-width:0' }, [
      el('div', { cls: 'title' }, [
        el('span', { cls: 'branch', text: x.branchFolder || x.branch }),
        el('span', { cls: 'purpose' + (x.purpose === '인쇄용' ? ' print' : ''), text: x.purpose }),
        el('span', { cls: 'event ev-' + x.eventKey, text: x.eventLabel.replace(/^\d+월 /, '') })
      ]),
      el('div', { cls: 'kw', text: x.keyword })
    ]),
    el('div', { cls: 'where' }, [
      el('span', { cls: 'mins', text: x.minutes != null ? x.minutes + '분' : '소요시간 없음' }), link])
  ]);
  if (hasFolder) {
    li.addEventListener('click', function (e) { if (!e.target.closest('a')) openRevision(x); });
    li.addEventListener('keydown', function (e) { if (e.key === 'Enter' && e.target === li) openRevision(x); });
  }
  return li;
}

function folderIdOf(x) { var m = String((x && x.designFile) || '').match(/\/folders\/([\w-]+)/); return m ? m[1] : ''; }
function doneByKey(key) { return doneData && doneData.items.filter(function (x) { return x.key === key; })[0]; }

function showView(v) {
  if (view === v) return;
  view = v;
  filters = filterState[v];
  $('tabTodo').setAttribute('aria-selected', String(v === 'todo'));
  $('tabDone').setAttribute('aria-selected', String(v === 'done'));
  cancelPick();
  if (v === 'done') {
    if (doneStale || !doneData) { $('lead').innerHTML = ''; setState('완료 내역을 불러오는 중…'); loadDone(); }
    else renderDone(doneData);
  } else if (current) {
    render(current);
  }
}

function statusBadge(res) {
  if (res.status === 'ready') return el('span', { cls: 'status st-ready', text: '업로드 가능' });
  if (res.status === 'create') {
    var n = res.segments.filter(function (s) { return s.status === 'new'; }).length;
    return el('span', { cls: 'status st-create', text: '폴더 ' + n + '개 만들기' });
  }
  return el('span', { cls: 'status st-ambiguous', text: '중복 폴더' });
}

/**
 * 경로: 기존=흐림, 신규=초록 +이름, 중복=빨강. 끝에 가장 깊은 기존 폴더 열기.
 * compact: 목록에서는 회차 / 지점 / 용도만 (연월·국가·02.팝업이벤트는 행에 이미 드러남), 전체 경로는 마우스를 올리면
 */
var COMPACT_FROM = 3;
function pathCell(res, tag, compact) {
  var box = el(tag || 'div', { cls: 'path' });
  var deepest = null;
  var full = res.segments.map(function (s) { return (s.status === 'new' ? '+' : '') + s.name; }).join(' / ');
  if (compact) box.title = full;
  res.segments.forEach(function (s, i) {
    if (s.status === 'exists') deepest = s.id;
    if (compact && i < COMPACT_FROM) return;
    if (compact && i === COMPACT_FROM) box.appendChild(el('span', { cls: 'sep', text: '… /' }));
    else if (i) box.appendChild(el('span', { cls: 'sep', text: '/' }));
    if (s.status === 'exists') box.appendChild(el('span', { cls: 'seg', text: s.name }));
    else if (s.status === 'new') box.appendChild(el('span', { cls: 'seg seg-new', text: '+' + s.name }));
    else if (s.status === 'ambiguous') box.appendChild(el('span', { cls: 'seg seg-ambiguous', text: s.name, title: '후보 폴더가 여러 개: ' + s.candidates.join(' / ') }));
    else box.appendChild(el('span', { cls: 'seg', text: s.name }));
  });
  if (deepest) {
    var a = el('a', { href: 'https://drive.google.com/drive/folders/' + deepest, target: '_blank', rel: 'noopener', text: '열기',
      title: res.status === 'ready' ? '업로드될 폴더 열기' : '마지막으로 있는 폴더 열기' });
    box.appendChild(a);
  }
  return box;
}

function markActive() {
  Array.prototype.forEach.call(document.querySelectorAll('.req'), function (li) {
    li.classList.toggle('active', !!panel && li.getAttribute('data-key') === panel.task.key);
  });
}

// ───────────────────────── 어느 요청에 올릴지 고르기 (③ 우클릭 보내기, 빈 곳에 놓기) ─────────────────────────
var picked = null; // 아직 요청을 정하지 않은 파일들

function startPick(files) {
  picked = Array.prototype.slice.call(files);
  var bar = $('pickBar');
  bar.innerHTML = '';
  var cancel = el('button', { cls: 'btn', type: 'button', text: '취소' });
  cancel.addEventListener('click', cancelPick);
  bar.appendChild(el('div', { cls: 'notice-bar pick' }, [
    el('span', { text: '이미지 ' + picked.length + '장을 어느 요청에 올릴까요? 아래 목록에서 요청을 선택해 주세요.' }), cancel]));
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
function cancelPick() { picked = null; $('pickBar').innerHTML = ''; }
function takePicked() { var f = picked; cancelPick(); return f; }

// ───────────────────────── 업로드 서랍 ─────────────────────────
var panel = null;

// 이번 실행 중 올렸거나 확인한 파일: 폴더 ID → { 파일명: 파일 ID }
// 드라이브 목록은 방금 올린 파일을 몇 초 늦게 보여줄 수 있어서, 서버만 믿으면 같은 이름을 "새 파일"로 또 만든다(중복).
// 여기 기록된 파일은 무조건 "새 버전으로 덮어쓰기"로 처리한다.
var knownFiles = {};
function remember(folderId, name, id) {
  if (folderId && name && id) (knownFiles[folderId] = knownFiles[folderId] || {})[name] = id;
}

/** 파일은 올렸는데 아직 시트에 완료 처리를 안 한 상태 (수정본 모드는 시트 기록이 없으므로 해당 없음) */
function pendingCompletion() {
  return !!panel && panel.mode !== 'revise' && !panel.completed && panel.items.some(function (it) { return it.state === 'done'; });
}

/**
 * 수정본 올리기 (완료 탭): 완료된 요청의 폴더에 같은 이름으로 올려 새 버전으로 교체. 시트는 건드리지 않는다.
 * 수정 요청은 메신저로 오고, 원본과 같은 파일명으로 작업한다는 실제 방식에 맞춤.
 */
function openRevision(x, files) {
  var folderId = folderIdOf(x);
  if (!folderId) return;
  if (panel && panel.busy) return;
  if (panel && panel.mode === 'revise' && panel.targetId === folderId) { if (files && files.length) addFiles(files); return; }
  if (pendingCompletion()) { warnPending(); return; }
  panel = { mode: 'revise', task: x, items: [], existing: Object.assign({}, knownFiles[folderId] || {}), busy: false,
            uploadedAny: panel ? panel.uploadedAny : false, targetId: folderId, completed: false };
  var chip = $('dlgBadge');
  chip.textContent = x.country; chip.style.setProperty('--shade', SHADE[x.country]);
  $('dlgTitle').textContent = '수정본 · ' + (x.branchFolder || x.branch) + ' ' + x.purpose;
  $('dlgKw').textContent = x.keyword;
  var box = $('dlgPath');
  box.innerHTML = '';
  box.appendChild(el('div', { cls: 'path' }, [el('span', { text: '완료된 요청 폴더' }),
    el('a', { href: x.designFile, target: '_blank', rel: 'noopener', text: '폴더 열기' })]));
  var grid = el('div', { cls: 'existing', id: 'existingGrid' }, [el('span', { cls: 'hint', text: '폴더의 파일을 불러오는 중…' })]);
  box.appendChild(grid);
  notice('info', '원본과 같은 이름의 파일은 새 버전으로 교체됩니다 (드라이브 링크는 그대로, 이전 버전은 드라이브에 남음). 시트는 바뀌지 않습니다.');
  $('files').innerHTML = '';
  call('apiListFiles', folderId).then(function (fs) {
    if (!panel || panel.task !== x) return;
    fs.forEach(function (f) { remember(folderId, f.name, f.id); panel.existing[f.name] = f.id; });
    renderExisting(fs);
    relabel();
  }).catch(function (e) { grid.innerHTML = ''; grid.appendChild(el('span', { cls: 'hint', text: '폴더 파일을 불러오지 못했습니다: ' + e.message })); });
  $('drawer').hidden = false;
  document.body.classList.add('drawer-open');
  markActive();
  if (files && files.length) addFiles(files); else renderPanel();
}

/** 수정본 서랍: 폴더에 지금 있는 파일 (썸네일 + 이름). 교체될 파일은 표시 */
function renderExisting(fs) {
  var grid = $('existingGrid');
  if (!grid) return;
  grid.innerHTML = '';
  if (!fs.length) { grid.appendChild(el('span', { cls: 'hint', text: '폴더가 비어 있습니다.' })); return; }
  var replacing = {};
  panel.items.forEach(function (it) { if (it.action === 'overwrite' && it.state !== 'error') replacing[it.file.name] = true; });
  fs.sort(function (a, b) { return a.name.localeCompare(b.name, 'ko', { numeric: true }); }).forEach(function (f) {
    var img = el('img', { src: 'https://drive.google.com/thumbnail?id=' + encodeURIComponent(f.id) + '&sz=w160', alt: '', loading: 'lazy' });
    img.addEventListener('error', function () { img.replaceWith(el('span', { cls: 'noimg', text: 'IMG' })); });
    grid.appendChild(el('figure', { cls: replacing[f.name] ? 'replacing' : '', title: f.name }, [img, el('figcaption', { text: f.name })]));
  });
  panel.existingList = fs;
}
/** 완료 처리 없이 떠나려 할 때: 막고 안내 (한 번 더 누르면 "완료 없이 닫기") */
function warnPending() {
  panel.closeArmed = true;
  notice('err', '올린 파일이 있는데 아직 시트에 완료 처리를 하지 않았습니다. 소요시간을 넣고 [완료 처리]를 눌러 주세요. ' +
    '완료하지 않고 닫으려면 [완료 없이 닫기]를 한 번 더 누르세요.');
  renderPanel();
  if (!$('minutes').disabled) $('minutes').focus();
}

function openPanel(t, files) {
  if (panel && panel.busy) return;
  // 같은 요청이 이미 열려 있으면 새로 열지 않고 파일만 추가 (서랍을 새로 열면 올린 기록이 사라져 중복 업로드로 이어짐)
  if (panel && !panel.completed && panel.task.key === t.key) { if (files && files.length) addFiles(files); return; }
  // 다른 요청으로 넘어가기 전에 지금 요청의 완료 처리부터 (완료 없이 떠나는 길은 "완료 없이 닫기" 버튼 하나뿐)
  if (pendingCompletion()) { warnPending(); return; }
  var known = (t.resolved && t.resolved.targetId && knownFiles[t.resolved.targetId]) || {};
  panel = { task: t, items: [], existing: Object.assign({}, known), busy: false, uploadedAny: panel ? panel.uploadedAny : false, targetId: null, completed: false };
  $('minutes').value = '';
  var chip = $('dlgBadge');
  chip.textContent = t.country; chip.style.setProperty('--shade', SHADE[t.country]);
  $('dlgTitle').textContent = (t.branchFolder || t.branch) + ' ' + t.purpose;
  $('dlgKw').textContent = t.keyword;
  $('dlgPath').innerHTML = '';
  $('dlgPath').appendChild(pathCell(t.resolved, 'div'));
  $('files').innerHTML = '';

  if (t.resolved.status === 'ambiguous') {
    notice('err', '같은 위치에 후보 폴더가 여러 개 있어 업로드할 수 없습니다. 드라이브에서 폴더를 하나로 정리한 뒤 새로고침해 주세요.');
  } else if (t.resolved.status === 'create') {
    var newOnes = t.resolved.segments.filter(function (s) { return s.status === 'new'; }).map(function (s) { return s.name; });
    notice('info', '업로드할 때 폴더를 새로 만듭니다: ' + newOnes.join(' / '));
  } else {
    notice('', '');
    call('apiListFiles', t.resolved.targetId).then(function (fs) {
      if (!panel || panel.task !== t) return;
      fs.forEach(function (f) {
        remember(t.resolved.targetId, f.name, f.id);
        if (!panel.existing[f.name]) panel.existing[f.name] = f.id;
      });
      relabel();
    }).catch(function () { /* 미리보기용 — 업로드 때 서버가 다시 판정 */ });
  }
  $('drawer').hidden = false;
  document.body.classList.add('drawer-open');
  markActive();
  if (files && files.length) addFiles(files); else renderPanel();
}

/**
 * 서랍 닫기. 닫혔으면(또는 원래 없었으면) true.
 * 완료 처리 전이면 막고 안내한다. 완료 없이 닫는 건 닫기 버튼으로 **두 번째** 눌렀을 때만 (byButton)
 * — Esc·다른 요청 클릭·디자이너 변경 같은 다른 동작으로는 실수로 빠져나가지 않게.
 */
function closePanel(byButton) {
  if (!panel) return true;
  if (panel.busy) return false;
  if (pendingCompletion() && !(byButton === true && panel.closeArmed)) { warnPending(); return false; }
  var reload = panel.uploadedAny;
  panel = null;
  $('drawer').hidden = true;
  document.body.classList.remove('drawer-open');
  markActive();
  if (reload) load();
  return true;
}

function notice(kind, content) {
  var n = $('dlgNotice');
  n.innerHTML = '';
  if (!kind) return;
  var d = el('div', { cls: 'notice ' + kind });
  if (typeof content === 'string') d.textContent = content; else d.appendChild(content);
  n.appendChild(d);
}

/** 1차 판정 (최종 판정은 업로드 직전 서버 Core.planUploads) */
function relabel() {
  var seen = {};
  panel.items.forEach(function (it) {
    if (it.state === 'done') return;
    var name = it.file.name;
    if (!ALLOWED.test(name)) { it.action = 'reject'; it.reason = 'JPG·PNG만 올릴 수 있습니다'; }
    else if (seen[name]) { it.action = 'reject'; it.reason = '같은 이름의 파일이 이미 있습니다'; }
    else if (panel.existing[name]) { it.action = 'overwrite'; it.reason = ''; }
    else { it.action = 'create'; it.reason = ''; }
    seen[name] = true;
  });
  renderPanel();
}

/** 같은 자리에 후보 폴더가 여러 개라 업로드를 막아야 하는지 (수정본 모드는 폴더가 정해져 있어 해당 없음) */
function isAmbiguous() { return !!(panel && panel.task.resolved && panel.task.resolved.status === 'ambiguous'); }

function addFiles(fileList) {
  if (!panel || panel.busy || panel.completed || isAmbiguous()) return;
  Array.prototype.forEach.call(fileList, function (f) { panel.items.push({ file: f, state: 'wait', progress: 0 }); });
  panel.items.sort(function (a, b) { return a.file.name.localeCompare(b.file.name, 'ko', { numeric: true }); });
  relabel();
}

function renderPanel() {
  if (!panel) return;
  var ul = $('files');
  ul.innerHTML = '';
  var revise = panel.mode === 'revise';
  panel.items.forEach(function (it, idx) {
    var tagText = (revise ? { create: '추가', overwrite: '교체', reject: '제외' } : { create: '새 파일', overwrite: '새 버전', reject: '제외' })[it.action] || '';
    var stateText = it.state === 'uploading' ? Math.round(it.progress * 100) + '%'
      : it.state === 'done' ? '완료' : it.state === 'error' ? (it.error || '실패')
      : it.action === 'reject' ? it.reason : '대기';
    var stateEl = el('div', { cls: 'fstate ' + it.state, text: stateText, title: it.error || it.reason || '' });
    if (it.state === 'uploading') stateEl.appendChild(el('div', { cls: 'bar' }, [el('i', { style: 'width:' + Math.round(it.progress * 100) + '%' })]));
    var rm = el('button', { cls: 'rm', type: 'button', title: '목록에서 빼기', 'aria-label': it.file.name + ' 빼기', text: '×' });
    rm.disabled = panel.busy || it.state === 'done';
    rm.addEventListener('click', function () { panel.items.splice(idx, 1); relabel(); });
    // 올릴 이미지 미리보기 (내 PC 파일이라 바로 보임) — 맞는 이미지인지 눈으로 확인
    if (!it.thumb && /^image\//.test(it.file.type || '')) { try { it.thumb = URL.createObjectURL(it.file); } catch (e) { it.thumb = ''; } }
    ul.appendChild(el('li', null, [
      el('span', { cls: 'fname', title: it.file.name }, [it.thumb ? el('img', { cls: 'fthumb', src: it.thumb, alt: '' }) : null, it.file.name]),
      el('span', { cls: 'fsize', text: fmtSize(it.file.size) }),
      el('span', { cls: 'tag ' + it.action, text: tagText }),
      stateEl, rm
    ]));
  });

  var todo = panel.items.filter(function (it) { return it.action !== 'reject' && it.state !== 'done'; });
  var done = panel.items.filter(function (it) { return it.state === 'done'; }).length;
  var failed = panel.items.filter(function (it) { return it.state === 'error'; }).length;
  var ow = todo.filter(function (it) { return it.action === 'overwrite'; }).length;
  var add = todo.length - ow;
  var info = [];
  if (todo.length) info.push(revise ? '교체 ' + ow + '개' + (add ? ', 추가 ' + add + '개' : '')
    : '올릴 파일 ' + todo.length + '개' + (ow ? ' (새 버전 ' + ow + ')' : ''));
  if (done) info.push('완료 ' + done);
  if (failed) info.push('실패 ' + failed);
  $('dlgInfo').textContent = info.join(', ');

  renderComplete(todo.length, done, failed);

  var amb = isAmbiguous();
  var btn = $('dlgUpload');
  btn.disabled = panel.busy || panel.completed || !todo.length || amb;
  // 어느 폴더로 / 무엇을 하는지 버튼에 바로 표시 — "인쇄용 폴더에 3개 올리기", "교체 3개 올리기"
  btn.textContent = panel.busy && !panel.completing ? '올리는 중…'
    : failed ? '실패한 파일 다시 올리기'
    : !todo.length ? '업로드'
    : revise ? (ow ? '교체 ' + ow + '개' : '') + (ow && add ? ' · ' : '') + (add ? '추가 ' + add + '개' : '') + ' 올리기'
    : panel.task.purpose + ' 폴더에 ' + todo.length + '개 올리기';
  if (revise && panel.existingList) renderExisting(panel.existingList); // 교체될 원본 표시 갱신
  $('dlgCancel').disabled = panel.busy;
  $('dlgCancel').textContent = panel.closeArmed && pendingCompletion() ? '완료 없이 닫기' : '닫기';
  $('dlgClose').disabled = panel.busy;
  $('drop').classList.toggle('disabled', panel.busy || panel.completed || amb);
}

/** 완료 처리: 파일이 1개 이상 올라간 뒤 표시, 남은/실패 파일이 없어야 버튼 활성 */
function renderComplete(remaining, done, failed) {
  var box = $('complete');
  if (panel.mode === 'revise') { box.hidden = true; return; } // 수정본은 시트 기록 없음
  box.hidden = !done && !panel.completed;
  renderNext();
  if (box.hidden) return;
  var ready = !remaining && !failed && done > 0 && !!panel.targetId;
  var mins = $('minutes').value.trim();
  var minsOk = /^\d+$/.test(mins) && +mins >= 1;

  box.classList.toggle('locked', !ready && !panel.completed);
  $('minutes').disabled = panel.busy || panel.completed || !ready;
  if (panel.completed) {
    $('completeTitle').textContent = '협업 시트에 완료 처리했습니다';
    $('completeHint').textContent = '폴더 링크, 작업완료 O, 소요시간 ' + mins + '분을 기록했습니다';
  } else if (!ready) {
    $('completeTitle').textContent = '시트에 완료 처리';
    $('completeHint').textContent = failed ? '실패한 파일 ' + failed + '개를 먼저 다시 올려 주세요. 모든 파일이 올라가야 완료 처리할 수 있습니다.'
      : '남은 파일 ' + remaining + '개를 먼저 올려 주세요. 모든 파일이 올라가야 완료 처리할 수 있습니다.';
  } else {
    $('completeTitle').textContent = '모두 올렸습니다. 시트에 완료 처리';
    $('completeHint').textContent = '소요시간을 넣고 Enter';
  }
  $('btnComplete').disabled = panel.busy || !!panel.completed || !ready || !minsOk;
  $('btnComplete').textContent = panel.completed ? '완료됨' : panel.completing ? '기록하는 중…' : '완료 처리';
}

function taskLabel(t) {
  return t.country + ' ' + (t.branchFolder || t.branch) + ' ' + t.purpose + ' (' + t.eventLabel + ')';
}
function indexOfKey(tasks, key) {
  for (var i = 0; i < tasks.length; i++) if (tasks[i].key === key) return i;
  return 0;
}

/** 다음 요청: 새로 불러온 목록에서 방금 끝낸 요청이 있던 자리 */
function pickNext() {
  // 필터가 걸려 있으면 필터 안에서만 다음 요청
  var rest = visibleTasks(current.tasks).filter(function (t) { return t.key !== panel.task.key; });
  panel.next = rest[panel.nextIndex] || rest[0] || null;
  panel.nextLoaded = true;
  renderPanel();
  if (panel.next) $('btnNext').focus();
}

function renderNext() {
  var row = $('nextRow');
  row.hidden = !panel.completed;
  if (row.hidden) return;
  var btn = $('btnNext');
  btn.hidden = false; btn.disabled = true;
  if (panel.nextError) {
    $('nextHint').textContent = '목록을 다시 불러오지 못했습니다. 서랍을 닫고 새로고침해 주세요. (' + panel.nextError + ')';
  } else if (!panel.nextLoaded) {
    $('nextHint').textContent = '남은 요청을 불러오는 중…';
  } else if (!panel.next) {
    $('nextHint').textContent = '남은 요청이 없습니다. 이번 주 작업을 모두 끝냈습니다.';
    btn.hidden = true;
  } else {
    var n = panel.next;
    var left = visibleTasks(current.tasks).length;
    $('nextHint').textContent = '남은 ' + left + '건' + (filterCount() ? '(필터 기준)' : '') + '. 다음은 ' + taskLabel(n) +
      (n.resolved.status === 'create' ? ', 폴더를 새로 만듭니다' : n.resolved.status === 'ambiguous' ? ', 중복 폴더 확인 필요' : '');
    btn.disabled = false;
  }
}

function completeTask() {
  var p = panel;
  if (!p || p.busy || p.completed) return;
  if ($('btnComplete').disabled) return;
  p.busy = true; p.completing = true;
  renderPanel();
  call('apiComplete', p.task.key, p.targetId, $('minutes').value.trim(), chosenDesigner)
    .then(function (r) {
      p.busy = false; p.completing = false;
      p.completed = true;
      p.nextIndex = current ? indexOfKey(visibleTasks(current.tasks), p.task.key) : 0;
      p.nextLoaded = false; p.next = null; p.nextError = '';
      p.uploadedAny = false;
      doneStale = true; // 완료 탭은 다음에 열 때 새로 불러옴
      notice('ok', taskLabel(p.task) + ' 요청에 기록했습니다. 소요시간 ' + r.minutes + '분.');
      renderPanel();
      load();
    })
    .catch(function (e) {
      p.busy = false; p.completing = false;
      notice('err', '시트에 기록하지 못했습니다: ' + e.message);
      renderPanel();
    });
}

function startUpload() {
  var p = panel;
  var todo = p.items.filter(function (it) { return it.action !== 'reject' && it.state !== 'done'; });
  if (!todo.length || p.busy) return;
  p.busy = true;
  todo.forEach(function (it) { it.state = 'wait'; it.error = ''; it.progress = 0; });
  notice('info', '폴더를 확인하는 중…');
  renderPanel();

  var metas = todo.map(function (it) { return { name: it.file.name, size: it.file.size }; });
  var prepCall = p.mode === 'revise'
    ? call('apiPrepareRevision', p.targetId, metas, chosenDesigner)   // 수정본: 완료된 요청 폴더 (서버가 다시 확인)
    : call('apiPrepareUpload', p.task.key, metas, chosenDesigner);
  prepCall.then(function (prep) {
    var known = knownFiles[prep.targetId] || {};
    prep.plans.forEach(function (plan, i) {
      var it = todo[i];
      // 서버가 "새 파일"이라 해도, 이번 실행에서 이미 올린 같은 이름이면 그 파일의 새 버전으로 (드라이브 목록 지연 대비)
      if (plan.action === 'create' && known[it.file.name]) { plan.action = 'overwrite'; plan.fileId = known[it.file.name]; }
      it.action = plan.action; it.fileId = plan.fileId; it.reason = plan.reason || '';
      if (plan.action === 'overwrite') { p.existing[it.file.name] = plan.fileId; remember(prep.targetId, it.file.name, plan.fileId); }
    });
    p.targetId = prep.targetId;
    if (prep.created.length) {
      p.uploadedAny = true;
      var segs = p.task.resolved.segments;
      segs.forEach(function (s) { if (s.status === 'new') s.status = 'exists'; });
      segs[segs.length - 1].id = prep.targetId;
      p.task.resolved.status = 'ready';
      $('dlgPath').innerHTML = '';
      $('dlgPath').appendChild(pathCell(p.task.resolved, 'div'));
    }
    notice('info', (prep.created.length ? '폴더를 만들었습니다: ' + prep.created.join(' / ') + '. ' : '') + '올리는 중…');
    renderPanel();

    var queue = todo.filter(function (it) { return it.action !== 'reject'; });
    return runPool(queue, PARALLEL, function (it) {
      it.state = 'uploading'; renderPanel();
      return uploadOne(it, prep.targetId, prep.token)
        .then(function (res) {
          it.state = 'done'; it.progress = 1;
          if (it.action === 'create' && res && res.id) { p.existing[it.file.name] = res.id; it.fileId = res.id; remember(prep.targetId, it.file.name, res.id);
            if (p.existingList && !p.existingList.some(function (f) { return f.name === it.file.name; })) p.existingList.push({ id: res.id, name: it.file.name }); }
          p.uploadedAny = true;
        })
        .catch(function (e) { it.state = 'error'; it.error = e.message; })
        .then(renderPanel);
    }).then(function () { return prep; });
  }).then(function (prep) {
    p.busy = false;
    var failed = p.items.filter(function (it) { return it.state === 'error'; }).length;
    var done = p.items.filter(function (it) { return it.state === 'done'; }).length;
    var a = el('a', { href: prep.folderUrl, target: '_blank', rel: 'noopener', text: '폴더 열기' });
    var made = prep.created.length ? '폴더 ' + prep.created.length + '개를 만들고 ' : '';
    notice(failed ? 'err' : 'ok', el('span', null, [
      made + (failed ? done + '개 올렸고 ' + failed + '개는 실패했습니다. 실패한 파일만 다시 올릴 수 있습니다. ' : done + '개 모두 올렸습니다. '), a]));
    renderPanel();
    if (!failed) $('minutes').focus();
  }).catch(function (e) {
    p.busy = false;
    notice('err', '업로드를 준비하지 못했습니다: ' + e.message);
    renderPanel();
  });
}

function runPool(items, n, worker) {
  var i = 0;
  function next() {
    if (i >= items.length) return Promise.resolve();
    var it = items[i++];
    return worker(it).then(next);
  }
  var lanes = [];
  for (var k = 0; k < Math.min(n, items.length); k++) lanes.push(next());
  return Promise.all(lanes);
}

/** Drive API resumable 업로드: 새 파일은 POST, 덮어쓰기는 PATCH /files/{id} (같은 파일의 새 버전) */
function uploadOne(it, targetId, token) {
  var overwrite = it.action === 'overwrite';
  var url = DRIVE_UPLOAD_URL + (overwrite ? '/' + encodeURIComponent(it.fileId) : '') +
            '?uploadType=resumable&supportsAllDrives=true&fields=id,name';
  var meta = overwrite ? {} : { name: it.file.name, parents: [targetId] };
  return fetch(url, {
    method: overwrite ? 'PATCH' : 'POST',
    headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify(meta)
  }).then(function (res) {
    if (!res.ok) return res.text().then(function (tx) { throw new Error('세션 시작 실패 (' + res.status + ')' + shortErr(tx)); });
    var loc = res.headers.get('Location');
    if (!loc) throw new Error('업로드 주소를 받지 못했습니다');
    return putFile(loc, it);
  });
}

function putFile(location, it) {
  return new Promise(function (resolve, reject) {
    var xhr = new XMLHttpRequest();
    xhr.open('PUT', location);
    xhr.setRequestHeader('Content-Type', it.file.type || 'application/octet-stream');
    xhr.upload.onprogress = function (e) { if (e.lengthComputable) { it.progress = e.loaded / e.total; renderPanel(); } };
    xhr.onload = function () {
      if (xhr.status >= 200 && xhr.status < 300) { try { resolve(JSON.parse(xhr.responseText || '{}')); } catch (e) { resolve({}); } }
      else reject(new Error('업로드 실패 (' + xhr.status + ')' + shortErr(xhr.responseText)));
    };
    xhr.onerror = function () { reject(new Error('네트워크 오류')); };
    xhr.send(it.file);
  });
}
function shortErr(tx) { try { var m = JSON.parse(tx).error.message; return m ? ': ' + m : ''; } catch (e) { return ''; } }

// ───────────────────────── 끌어다 놓기 (①② ) ─────────────────────────
var dragDepth = 0;
function hasFiles(e) { return e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') >= 0; }
function rowAt(e) { return e.target.closest && e.target.closest('.req:not(.no-folder)'); } // 할 일 행 = 업로드, 완료 행 = 수정본 (폴더 링크 없는 완료 행 제외)
function clearTargets() { Array.prototype.forEach.call(document.querySelectorAll('.req.drop-target'), function (r) { r.classList.remove('drop-target'); }); }
function taskByKey(key) { return current && current.tasks.filter(function (t) { return t.key === key; })[0]; }

window.addEventListener('dragenter', function (e) {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth++;
  document.body.classList.add('dragging');
});
window.addEventListener('dragover', function (e) {
  if (!hasFiles(e)) return;
  e.preventDefault();
  var row = rowAt(e);
  if (row && !row.classList.contains('drop-target')) { clearTargets(); row.classList.add('drop-target'); }
  if (!row) clearTargets();
});
window.addEventListener('dragleave', function (e) {
  if (!hasFiles(e)) return;
  if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('dragging'); clearTargets(); }
});
window.addEventListener('drop', function (e) {
  e.preventDefault(); // 브라우저가 이미지를 열어버리지 않도록
  dragDepth = 0;
  document.body.classList.remove('dragging');
  clearTargets();
  if (!hasFiles(e) || !e.dataTransfer.files.length) return;
  var files = Array.prototype.slice.call(e.dataTransfer.files);
  var row = rowAt(e);
  if (row) {                                   // ① 요청 행 위
    var t = taskByKey(row.getAttribute('data-key'));
    if (row.classList.contains('drow')) { var x = doneByKey(row.getAttribute('data-key')); if (x) openRevision(x, files); } // 완료 행 → 수정본
    else if (t) { cancelPick(); openPanel(t, files); }
  } else if (panel && !panel.completed) {      // ② 서랍이 열려 있으면 어디든
    addFiles(files);
  } else if (current) {                        // 빈 곳 → 요청 고르기 (완료 탭이었다면 할 일 탭으로)
    showView('todo');
    startPick(files);
  }
});

// ③ 탐색기 우클릭 → 연결 프로그램 → 팝업 업로드 (설치된 앱에서만)
if ('launchQueue' in window) {
  window.launchQueue.setConsumer(function (params) {
    if (!params.files || !params.files.length) return;
    Promise.all(params.files.map(function (h) { return h.getFile(); })).then(function (files) {
      if (panel && !panel.completed && !panel.busy) addFiles(files);
      else { showView('todo'); startPick(files); }
    });
  });
}

// ───────────────────────── 이벤트 ─────────────────────────
$('refresh').addEventListener('click', function () { if (view === 'done') loadDone(); else load(); });
$('tabTodo').addEventListener('click', function () { showView('todo'); });
$('tabDone').addEventListener('click', function () { showView('done'); });
$('settings').addEventListener('click', function () { toggleMenu(false); if (closePanel()) { current = null; showSetup(); } });
$('acct').addEventListener('click', function (e) { e.stopPropagation(); toggleMenu(); });
$('acctMenu').addEventListener('click', function (e) { e.stopPropagation(); });
document.addEventListener('click', function () { toggleMenu(false); });
$('menuCheck').addEventListener('click', function () { toggleMenu(false); bridge ? checkAccount() : connect(); });
$('menuGoogle').addEventListener('click', function () { toggleMenu(false); });
// 다른 창(구글 계정 전환 등)에서 돌아오면 5분 넘게 지났을 때만 다시 확인
window.addEventListener('focus', function () {
  if (bridge && (!account.checkedAt || Date.now() - account.checkedAt > RECHECK_MS)) checkAccount();
});
$('dlgClose').addEventListener('click', function () { closePanel(true); });
$('dlgCancel').addEventListener('click', function () { closePanel(true); });
$('dlgUpload').addEventListener('click', startUpload);
$('btnComplete').addEventListener('click', completeTask);
$('btnNext').addEventListener('click', function () { if (panel && panel.next) openPanel(panel.next); });
$('minutes').addEventListener('input', function () { if (panel) renderPanel(); });
$('minutes').addEventListener('keydown', function (e) { if (e.key === 'Enter') completeTask(); });
document.addEventListener('keydown', function (e) {
  if (e.key !== 'Escape') return;
  if (!$('acctMenu').hidden) toggleMenu(false);
  else if (picked) cancelPick(); else closePanel();
});
$('fileInput').addEventListener('change', function () { addFiles(this.files); this.value = ''; });

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
$('ver').textContent = 'v' + CLIENT_VERSION;
chosenDesigner = store('designer'); // 이 PC에서 마지막으로 고른 디자이너
connect();

// 완료 처리 전에 앱 창을 닫으려 하면 브라우저가 한 번 확인
window.addEventListener('beforeunload', function (e) {
  if (pendingCompletion()) { e.preventDefault(); e.returnValue = ''; }
});
