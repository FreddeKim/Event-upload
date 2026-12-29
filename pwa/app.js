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
var CLIENT_VERSION = '2026.12.29-1';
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
/** 업로드일까지 남은 날: 지남(빨강) · 오늘(로즈) · 내일(주황) · D-N(일주일 안) · 그 밖은 '업로드' */
function dueLabel(s) {
  var m = /(\d{4})\D+(\d{1,2})\D+(\d{1,2})/.exec(s || ''), text = '업로드', cls = '';
  if (m) {
    var now = new Date(), today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    var diff = Math.round((new Date(+m[1], +m[2] - 1, +m[3]) - today) / 86400000);
    if (diff < 0) { text = -diff + '일 지남'; cls = ' over'; }
    else if (diff === 0) { text = '오늘'; cls = ' today'; }
    else if (diff === 1) { text = '내일'; cls = ' soon'; }
    else if (diff < 7) text = 'D-' + diff;
  }
  return el('span', { cls: 'date-label' + cls, text: text });
}
function shortDate(s) { var m = /(\d{4})\D+(\d{1,2})\D+(\d{1,2})/.exec(s || ''); return m ? m[2].padStart(2, '0') + '.' + m[3].padStart(2, '0') : s; }
function store(k, v) { try { if (v === undefined) return localStorage.getItem(k) || ''; localStorage.setItem(k, v); } catch (e) { return ''; } }

// ───────────────────────── 연결 ─────────────────────────
var bridge = null;

function call(fn) {
  var args = Array.prototype.slice.call(arguments, 1);
  if (!bridge) return Promise.reject(new Error('서버에 연결되어 있지 않습니다 — 연결 설정을 확인해 주세요.'));
  var t0 = Date.now();
  return bridge.call.apply(bridge, [fn].concat(args)).then(function (r) { recordSpeed(fn, Date.now() - t0); return r; });
}

// ── 속도 기록: 요청 종류별 최근 30번 (보통값 / 가장 느린 값). 버전 표시에 마우스를 올리면 보임 ──
var SPEED_NAMES = { apiGetTasks: '업무 목록', apiPrepareUpload: '올릴 준비', apiPrepareRevision: '수정본 준비', upload: '파일 전송',
  apiComplete: '시트 완료 기록', apiGetCompleted: '완료 내역', apiListFiles: '폴더 파일 확인', apiWhoAmI: '계정 확인' };
var speedLog = {}, lastServerTiming = null;
function recordSpeed(kind, ms, bytes) {
  var L = speedLog[kind] = speedLog[kind] || [];
  L.push({ ms: ms, bytes: bytes || 0 });
  if (L.length > 30) L.shift();
  renderSpeed();
}
function renderSpeed() {
  var sec = function (ms) { return (ms / 1000).toFixed(1) + '초'; };
  var lines = ['속도 (보통 / 가장 느림 · 횟수)'];
  Object.keys(SPEED_NAMES).forEach(function (k) {
    var L = speedLog[k];
    if (!L || !L.length) return;
    var ms = L.map(function (x) { return x.ms; }).sort(function (a, b) { return a - b; });
    var line = SPEED_NAMES[k] + ' ' + sec(ms[ms.length >> 1]) + ' / ' + sec(ms[ms.length - 1]) + ' · ' + L.length + (k === 'upload' ? '장' : '회');
    if (k === 'upload') {
      var bytes = L.reduce(function (a, x) { return a + x.bytes; }, 0), total = L.reduce(function (a, x) { return a + x.ms; }, 0);
      if (total > 500) line += ' (평균 ' + (bytes / 1048576 / (total / 1000)).toFixed(1) + 'MB/초)';
    }
    if (k === 'apiGetTasks' && lastServerTiming) {
      var tm = lastServerTiming;
      line += '\n   └ 마지막 서버 ' + sec(tm.totalMs) + ': 시트 ' + sec(tm.sheetMs) + ' · ' + tm.rows + '행, 드라이브 폴더 조회 ' +
        tm.listCalls + '회 ' + sec(tm.driveMs) + ', 캐시 ' + tm.listCacheHits + '회' + (tm.driveApi ? '' : ', 느린 방식');
    }
    lines.push(line);
  });
  $('ver').title = lines.join('\n');
}

function connect() {
  var url = store('execUrl') || DEFAULT_EXEC_URL;
  if (!url) return showSetup();
  if (!current) { setState('회사 계정으로 연결하는 중…'); showSnapshot(); }
  if (bridge && bridge.frame) bridge.frame.remove();
  bridge = null;
  var local = /^http:\/\/(127\.0\.0\.1|localhost)/.test(url);
  PopupBridge.connect(url, local ? { allowOrigin: LOCAL_ORIGIN } : {})
    // 계정 확인과 업무 목록은 서로 상관없으므로 동시에 (예전엔 계정 확인이 끝나야 목록을 요청해 왕복 1번만큼 늦었음)
    .then(function (b) { bridge = b; $('refresh').disabled = false; checkAccount(); return load(); })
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

var loadSeq = 0, lastLoadAt = 0;

// ── 입력 중이면 다시 그리기 미루기: 새 목록이 와도 소요시간·검색 입력이나 폴더째 올리기 표를 날리지 않는다 ──
var pendingRender = false;
function busyTyping() {
  var a = document.activeElement;
  // 글자 입력 칸만 (디자이너 선택 같은 드롭다운은 고른 뒤에도 포커스가 남아 있어 제외)
  if (a && (a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && /^(text|search|number)$/.test(a.type))) && ($('lead').contains(a) || $('list').contains(a))) return true;
  return !$('bulk').hidden; // 폴더째 올리기 확인 표가 열려 있음
}
function renderWhenFree() {
  if (busyTyping()) { pendingRender = true; return; }
  pendingRender = false;
  render(current);
}
function flushRender() { if (pendingRender && current) setTimeout(function () { if (pendingRender) renderWhenFree(); }, 0); }
document.addEventListener('focusout', flushRender);

// ── 창으로 돌아오면 목록 새로고침: 마지막으로 불러온 지 3분이 넘었을 때만 조용히 (시트에서 바뀐 내용 반영) ──
var AUTO_REFRESH_MS = 3 * 60 * 1000;
function refreshOnReturn() {
  if (document.hidden || !bridge || !current || current.stale || $('refresh').disabled) return;
  if (Date.now() - lastLoadAt < AUTO_REFRESH_MS) return;
  load();
  doneStale = true;              // 완료 탭은 다음에 열 때 새로 불러옴
  if (view === 'done' && !busyTyping()) loadDone();
}
window.addEventListener('focus', refreshOnReturn);
document.addEventListener('visibilitychange', refreshOnReturn);

function load() {
  $('refresh').disabled = true;
  if (!current) setState('협업 시트와 드라이브 폴더를 확인하는 중…');
  else if (current.stale) render(current);           // "새로 불러오는 중" 표시
  var seq = ++loadSeq, t0 = Date.now();
  return call('apiGetTasks', chosenDesigner)
    .then(function (r) {
      if (seq !== loadSeq) return;                      // 더 나중에 부른 요청이 있으면 그 결과를 씀
      $('refresh').disabled = false; current = r; lastLoadAt = Date.now();
      showTiming(r.timing, Date.now() - t0);
      saveSnapshot(r);
      // 완료 처리가 끝난 요청은 시트에서 빠졌으니 대기열 기록도 행과 연결을 끊음 (목록에서 자연히 사라짐)
      renderWhenFree();
    })
    .catch(function (e) {
      if (seq !== loadSeq) return;
      $('refresh').disabled = false;
      if (current && current.stale) { current.loadError = e.message; render(current); return; } // 지난 목록은 그대로 두고 알림
      if (view === 'todo') setState('불러오지 못했습니다: ' + e.message, true);
    });
}

// ── 지난 목록 먼저 보여 주기: 앱을 열면 서버 응답(수 초)을 기다리지 않고 직전 목록을 바로 표시 ──
// 지난 목록이 보이는 동안에는 올리기를 막는다 (그사이 시트가 바뀌었을 수 있음). 새 목록이 오면 바꿔 끼움.
var SNAPSHOT_KEY = 'lastTasks';
function saveSnapshot(r) {
  try { store(SNAPSHOT_KEY, JSON.stringify({ designer: chosenDesigner || '', at: Date.now(), data: r })); } catch (e) { /* 저장 공간 부족 등 — 무시 */ }
}
function showSnapshot() {
  var snap = null;
  try { snap = JSON.parse(store(SNAPSHOT_KEY) || 'null'); } catch (e) { snap = null; }
  if (!snap || !snap.data || (snap.designer || '') !== (chosenDesigner || '')) return;
  if (Date.now() - snap.at > 7 * 24 * 3600 * 1000) return;     // 일주일 넘은 건 보여주지 않음
  current = snap.data;
  current.stale = true;
  current.staleAt = snap.at;
  render(current);
}
/** 지난 목록을 보고 있으면 안내하고 false (올리기·폴더째 올리기 막기) */
function ensureFresh() {
  if (!current || !current.stale) return true;
  toast('최신 업무 목록을 불러오는 중입니다. 잠시 후 다시 해 주세요.');
  return false;
}

/** 속도 측정값: 버전 표시에 마우스를 올리면 보임 (콘솔에도 기록) */
function showTiming(tm, roundTripMs) {
  lastServerTiming = tm || null;
  renderSpeed();
  if (window.console) console.info('[속도] 업무 목록 ' + (roundTripMs / 1000).toFixed(1) + '초', tm || '');
}

function renderVersion(v) {
  $('ver').textContent = 'v' + CLIENT_VERSION;
  var box = $('verWarn');
  box.innerHTML = '';
  var code = v && v.code, core = v && v.core;
  if (code === CLIENT_VERSION && core === CLIENT_VERSION) return;
  var show = function (x) { return x || '이전 버전'; };
  // 서버가 앱보다 새 버전이면 = 서버 배포는 끝났고 이 창이 예전 화면 파일을 쓰는 중 → 화면만 새로 받으면 됨
  if (code === core && verNum(code) > verNum(CLIENT_VERSION)) {
    var btn = el('button', { cls: 'btn primary', type: 'button', text: '새 화면 적용' });
    btn.addEventListener('click', function () { btn.disabled = true; btn.textContent = '받는 중…'; applyNewShell(); });
    box.appendChild(el('div', { cls: 'notice-bar warn' }, [
      el('span', { text: '새 버전(' + code + ')이 배포됐습니다. 이 창은 아직 이전 화면(' + CLIENT_VERSION + ')입니다.' }), btn]));
    return;
  }
  box.appendChild(el('div', { cls: 'notice-bar warn', text:
    '앱과 서버 파일의 버전이 다릅니다. 앱 ' + CLIENT_VERSION + ', Code.gs ' + show(code) + ', Core.gs ' + show(core) +
    '. 서버 파일을 모두 최신으로 붙여넣고 새 버전으로 배포해 주세요.' }));
}
// '2026.12.18-2' → 비교 가능한 숫자 (연월일 + 같은 날 순번)
function verNum(v) {
  var m = /^(\d{4})\.(\d{2})\.(\d{2})-(\d+)$/.exec(v || '');
  return m ? Number(m[1] + m[2] + m[3]) * 1000 + Number(m[4]) : 0;
}
// 브라우저 캐시(GitHub Pages는 10분 보관)를 건너뛰고 화면 파일을 새로 받은 뒤 다시 열기
function applyNewShell() {
  var files = ['./', 'index.html', 'app.css', 'app.js', 'bulk.js', 'bridge-client.js', 'sw.js'];
  var reg = 'serviceWorker' in navigator ? navigator.serviceWorker.getRegistration().then(function (r) { return r && r.update(); }) : Promise.resolve();
  Promise.all(files.map(function (f) { return fetch(f, { cache: 'reload' }).catch(function () {}); }).concat([reg.catch(function () {})]))
    .then(function () { location.reload(); });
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
  var open = sheetIsOpen();
  var btn = el('button', { cls: 'sheet-btn sheet-toggle', type: 'button', title: '협업 시트를 이 화면 오른쪽에 열기 · 닫기' },
    [icon, open ? '협업 시트 닫기' : '협업 시트 열기']);
  btn.addEventListener('click', function () { if (sheetIsOpen()) closeSheet(); else openSheet(); });
  var tab = el('a', { cls: 'sheet-tab', href: url, target: '_blank', rel: 'noopener', title: '협업 시트를 새 탭에서 열기', text: '↗' });
  return el('span', { cls: 'sheet-group' }, [btn, tab]);
}

// ───────────────────────── 협업 시트 칸 (오른쪽) ─────────────────────────
// 시트는 브라우저에 로그인된 본인 계정으로 열린다 — 앱에 연결된 계정(authuser)을 지정해 다른 계정으로 열리는 것을 막는다.
var SHEET_W_KEY = 'sheetWidth';
function sheetIsOpen() { return document.body.classList.contains('sheet-open'); }
function sheetSrc(row) {
  var q = account.email ? '?authuser=' + encodeURIComponent(account.email) : '';
  var gid = current && current.sheetGid != null ? current.sheetGid : 0;
  return current.sheetUrl + q + '#gid=' + gid + (row ? '&range=A' + row : '');
}
/** row: 시트 행 번호를 주면 그 행으로 이동 (이미 열려 있으면 다시 불러오지 않고 # 부분만 바꿔 이동) */
function openSheet(row) {
  if (!current || !current.sheetUrl || current.sheetUrl === '#') return;
  var f = $('spFrame'), src = sheetSrc(row);
  if (!f.getAttribute('src') || row || f.getAttribute('src').split('#')[0] !== src.split('#')[0]) f.setAttribute('src', src);
  $('spTab').href = src;
  $('sheetPane').hidden = false;
  document.body.classList.add('sheet-open');
  syncSheetButtons();
}
function closeSheet() {
  $('sheetPane').hidden = true;
  document.body.classList.remove('sheet-open');
  syncSheetButtons();
}
function syncSheetButtons() {
  var open = sheetIsOpen();
  Array.prototype.forEach.call(document.querySelectorAll('.sheet-toggle'), function (b) {
    b.lastChild.textContent = open ? '협업 시트 닫기' : '협업 시트 열기';
  });
}
function setSheetWidth(px, save) {
  var max = Math.max(360, window.innerWidth - 420); // 목록 자리는 최소 420px 남긴다
  px = Math.round(Math.min(Math.max(px, 360), max));
  document.documentElement.style.setProperty('--sheet', px + 'px');
  if (save) store(SHEET_W_KEY, String(px));
}
(function initSheetPane() {
  var saved = parseInt(store(SHEET_W_KEY), 10);
  if (saved) setSheetWidth(saved, false);
  $('spClose').addEventListener('click', closeSheet);
  $('spReload').addEventListener('click', function () { load(); });
  // 경계 끌어서 폭 조절 — 끄는 동안 시트(iframe)가 마우스를 가로채지 않게
  var handle = $('spResize');
  handle.addEventListener('pointerdown', function (e) {
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    document.body.classList.add('sp-dragging');
    var move = function (ev) { setSheetWidth(window.innerWidth - ev.clientX, false); };
    var up = function (ev) {
      handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', up);
      document.body.classList.remove('sp-dragging');
      setSheetWidth(window.innerWidth - ev.clientX, true);
    };
    handle.addEventListener('pointermove', move); handle.addEventListener('pointerup', up);
  });
})();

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
  var bulkBtn = r.tasks.length ? el('button', { cls: 'bulk-btn', type: 'button', title: '지점 폴더 여러 개를 한 번에 — 폴더 이름으로 요청을 찾아 짝짓습니다 (폴더를 목록에 끌어다 놓아도 됩니다)', text: '폴더째 올리기' }) : null;
  if (bulkBtn) bulkBtn.addEventListener('click', function () { if (ensureFresh()) $('dirInput').click(); });
  var head = el('div', { cls: 'lead' }, [h1, designerPicker(r), sheetButton(r.sheetUrl), bulkBtn,
    r.stale
      ? el('span', { cls: 'stale' + (r.loadError ? ' err' : ''), text: r.loadError
          ? '지난 목록(' + staleTime(r.staleAt) + ' 기준)입니다 · 새로 불러오지 못했습니다: ' + r.loadError
          : '지난 목록(' + staleTime(r.staleAt) + ' 기준) · 최신 목록 불러오는 중…' })
      : el('span', { cls: 'meta', text: '제외: 완료 ' + ex.done + ', 홈페이지 ' + ex.homepage + ', 다른 디자이너 ' + ex.otherDesigner + ' (' + r.loadedAt + ' 기준)' })]);
  document.body.classList.toggle('is-stale', !!r.stale);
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

function staleTime(at) {
  var d = new Date(at), today = new Date().toDateString() === d.toDateString();
  return (today ? '' : (d.getMonth() + 1) + '/' + d.getDate() + ' ') + d.toTimeString().slice(0, 5);
}

function rowEl(t) {
  var job = jobFor(t.key);
  // 올리는 중(또는 실패해 손봐야 하는) 요청: 상태·경로 대신 진행 상황, 다시 열거나 놓을 수 없음
  var where = job
    ? el('div', { cls: 'where' }, [el('span', { cls: 'status st-job' + (job.state === 'failed' ? ' st-fail' : ''), 'data-jobkey': t.key, text: jobRowText(job) })])
    : el('div', { cls: 'where' }, [rowSheetBtn(t.row), statusBadge(t.resolved), pathCell(t.resolved, 'div', true)]);
  var li = el('li', { cls: 'req' + (job ? ' in-queue' : ''), 'data-key': t.key, tabindex: '0', style: '--shade:' + SHADE[t.country], title: job ? '올리는 중 — 아래 진행 상황에서 확인' : t.uploadDate + ' 업로드' }, [
    el('div', null, [el('span', { cls: 'date', text: shortDate(t.uploadDate) }), dueLabel(t.uploadDate)]),
    el('div', { style: 'min-width:0' }, [
      el('div', { cls: 'title' }, [
        countryBadge(t.country),
        el('span', { cls: 'branch', text: t.branchFolder || t.branch }),
        el('span', { cls: 'purpose' + (t.purpose === '인쇄용' ? ' print' : ''), text: t.purpose }),
        el('span', { cls: 'event ev-' + t.eventKey, text: t.eventLabel.replace(/^\d+월 /, '') }) // "팝업 1차", "첫방문"
      ]),
      el('div', { cls: 'kw', text: t.keyword })
    ]),
    where
  ]);
  li.addEventListener('click', function (e) {
    if (e.target.closest('a, button')) return;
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
    el('span', { cls: 'hint', text: '수정 작업 시 수정이미지를 끌어다 놓으세요.' })]));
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
    el('div', null, [el('span', { cls: 'date', text: shortDate(x.uploadDate) }), el('span', { cls: 'date-label', text: '업로드' })]),
    el('div', { style: 'min-width:0' }, [
      el('div', { cls: 'title' }, [
        countryBadge(x.country),
        el('span', { cls: 'branch', text: x.branchFolder || x.branch }),
        el('span', { cls: 'purpose' + (x.purpose === '인쇄용' ? ' print' : ''), text: x.purpose }),
        el('span', { cls: 'event ev-' + x.eventKey, text: x.eventLabel.replace(/^\d+월 /, '') })
      ]),
      el('div', { cls: 'kw', text: x.keyword })
    ]),
    el('div', { cls: 'where' }, [
      rowSheetBtn(x.row), el('span', { cls: 'mins', text: x.minutes != null ? x.minutes + '분' : '소요시간 없음' }), link])
  ]);
  if (hasFolder) {
    li.addEventListener('click', function (e) { if (!e.target.closest('a, button')) openRevision(x); });
    li.addEventListener('keydown', function (e) { if (e.key === 'Enter' && e.target === li) openRevision(x); });
  }
  return li;
}

/** 행의 [시트 N행] — 오른쪽 시트 칸을 열고 그 행으로 이동 */
function rowSheetBtn(row) {
  if (!row || !current || !current.sheetUrl || current.sheetUrl === '#') return null;
  var b = el('button', { cls: 'row-sheet', type: 'button', title: '협업 시트에서 이 요청의 행(' + row + '행) 보기', text: '시트 ' + row + '행' });
  b.addEventListener('click', function (e) { e.stopPropagation(); openSheet(row); });
  return b;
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

// ───────────────────────── 업로드 서랍 (무엇을 올릴지 정하는 곳) ─────────────────────────
// 서랍에서 이미지·소요시간을 정하고 [올리기]를 누르면 서랍은 바로 닫히고, 실제 업로드와 시트 완료 처리는
// 아래 "업로드 대기열"이 뒤에서 한다 → 올라가는 동안 다른 요청을 계속 작업할 수 있다.
var panel = null;

// 이번 실행 중 올렸거나 확인한 파일: 폴더 ID → { 파일명: 파일 ID }
// 드라이브 목록은 방금 올린 파일을 몇 초 늦게 보여줄 수 있어서, 서버만 믿으면 같은 이름을 "새 파일"로 또 만든다(중복).
// 여기 기록된 파일은 무조건 "새 버전으로 덮어쓰기"로 처리한다.
var knownFiles = {};
function remember(folderId, name, id) {
  if (folderId && name && id) (knownFiles[folderId] = knownFiles[folderId] || {})[name] = id;
}

/**
 * 수정본 올리기 (완료 탭): 완료된 요청의 폴더에 같은 이름으로 올려 새 버전으로 교체. 시트는 건드리지 않는다.
 * 수정 요청은 메신저로 오고, 원본과 같은 파일명으로 작업한다는 실제 방식에 맞춤.
 */
function openRevision(x, files) {
  var folderId = folderIdOf(x);
  if (!folderId) return;
  if (panel && panel.mode === 'revise' && panel.targetId === folderId) { if (files && files.length) addFiles(files); return; }
  panel = { mode: 'revise', task: x, key: 'rev:' + folderId, items: [], existing: Object.assign({}, knownFiles[folderId] || {}), targetId: folderId };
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
  var mine = panel;
  call('apiListFiles', folderId).then(function (fs) {
    if (panel !== mine) return;
    fs.forEach(function (f) { remember(folderId, f.name, f.id); panel.existing[f.name] = f.id; });
    renderExisting(fs);
    relabel();
  }).catch(function (e) { grid.innerHTML = ''; grid.appendChild(el('span', { cls: 'hint', text: '폴더 파일을 불러오지 못했습니다: ' + e.message })); });
  showDrawer();
  if (files && files.length) addFiles(files); else renderPanel();
}

/** 수정본 서랍: 폴더에 지금 있는 파일 (썸네일 + 이름). 교체될 파일은 표시 */
function renderExisting(fs) {
  var grid = $('existingGrid');
  if (!grid || !panel) return;
  grid.innerHTML = '';
  if (!fs.length) { grid.appendChild(el('span', { cls: 'hint', text: '폴더가 비어 있습니다.' })); return; }
  var replacing = {};
  panel.items.forEach(function (it) { if (it.action === 'overwrite') replacing[it.file.name] = true; });
  fs.sort(function (a, b) { return a.name.localeCompare(b.name, 'ko', { numeric: true }); }).forEach(function (f) {
    var img = el('img', { src: 'https://drive.google.com/thumbnail?id=' + encodeURIComponent(f.id) + '&sz=w160', alt: '', loading: 'lazy' });
    img.addEventListener('error', function () { img.replaceWith(el('span', { cls: 'noimg', text: 'IMG' })); });
    grid.appendChild(el('figure', { cls: replacing[f.name] ? 'replacing' : '', title: f.name }, [img, el('figcaption', { text: f.name })]));
  });
  panel.existingList = fs;
}

function openPanel(t, files) {
  if (!ensureFresh()) return;
  // 이미 올리는 중인 요청이면 서랍을 다시 열지 않음 (같은 요청을 두 번 완료 처리하는 일 방지)
  var running = jobFor(t.key);
  if (running) {
    toast(taskLabel(t) + (running.state === 'done' ? ' 요청은 방금 완료 처리했습니다.' : ' 요청은 이미 올리는 중입니다. 왼쪽 아래 진행 상황에서 확인해 주세요.'));
    openQueue(); return;
  }
  // 같은 요청이 열려 있으면 새로 열지 않고 파일만 추가
  if (panel && panel.mode === 'upload' && panel.task.key === t.key) { if (files && files.length) addFiles(files); return; }
  var known = (t.resolved && t.resolved.targetId && knownFiles[t.resolved.targetId]) || {};
  panel = { mode: 'upload', task: t, key: t.key, items: [], existing: Object.assign({}, known), targetId: null };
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
    notice('info', '올릴 때 폴더를 새로 만듭니다: ' + newOnes.join(' / '));
  } else {
    notice('', '');
    var mine = panel;
    call('apiListFiles', t.resolved.targetId).then(function (fs) {
      if (panel !== mine) return;
      fs.forEach(function (f) {
        remember(t.resolved.targetId, f.name, f.id);
        if (!panel.existing[f.name]) panel.existing[f.name] = f.id;
      });
      relabel();
    }).catch(function () { /* 미리보기용 — 올릴 때 서버가 다시 판정 */ });
  }
  showDrawer();
  if (files && files.length) addFiles(files); else renderPanel();
}

function showDrawer() {
  $('drawer').hidden = false;
  document.body.classList.add('drawer-open');
  markActive();
}

/** 서랍 닫기 (올리는 일은 대기열이 맡으므로 언제든 닫을 수 있음). 항상 true */
function closePanel() {
  if (!panel) return true;
  panel.items.forEach(function (it) { if (it.thumb && !it.queued) { try { URL.revokeObjectURL(it.thumb); } catch (e) { /* 무시 */ } } });
  panel = null;
  $('drawer').hidden = true;
  document.body.classList.remove('drawer-open');
  markActive();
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

/** 1차 판정 (최종 판정은 올리기 직전 서버 Core.planUploads) */
function relabel() {
  if (!panel) return;
  var seen = {};
  panel.items.forEach(function (it) {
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
  if (!panel || isAmbiguous()) return;
  Array.prototype.forEach.call(fileList, function (f) { panel.items.push({ file: f }); });
  panel.items.sort(function (a, b) { return a.file.name.localeCompare(b.file.name, 'ko', { numeric: true }); });
  relabel();
}

function minutesValue() {
  var m = $('minutes').value.trim();
  return /^\d+$/.test(m) && +m >= 1 ? m : '';
}

function renderPanel() {
  if (!panel) return;
  var ul = $('files');
  ul.innerHTML = '';
  var revise = panel.mode === 'revise';
  panel.items.forEach(function (it, idx) {
    var tagText = (revise ? { create: '추가', overwrite: '교체', reject: '제외' } : { create: '새 파일', overwrite: '새 버전', reject: '제외' })[it.action] || '';
    var stateEl = el('div', { cls: 'fstate', text: it.action === 'reject' ? it.reason : '', title: it.reason || '' });
    var rm = el('button', { cls: 'rm', type: 'button', title: '목록에서 빼기', 'aria-label': it.file.name + ' 빼기', text: '×' });
    rm.addEventListener('click', function () { panel.items.splice(idx, 1); relabel(); });
    // 올릴 이미지 미리보기 (내 PC 파일이라 바로 보임) — 맞는 이미지인지 눈으로 확인
    if (!it.thumb && /^image\//.test(it.file.type || '')) { try { it.thumb = URL.createObjectURL(it.file); } catch (e) { it.thumb = ''; } }
    var thumb = it.thumb ? el('img', { cls: 'fthumb', src: it.thumb, alt: '' }) : null;
    if (thumb) thumb.addEventListener('error', function () { thumb.remove(); }); // 이미지로 읽을 수 없으면 미리보기만 숨김
    ul.appendChild(el('li', null, [
      el('span', { cls: 'fname', title: it.file.name }, [thumb, it.file.name]),
      el('span', { cls: 'fsize', text: fmtSize(it.file.size) }),
      el('span', { cls: 'tag ' + it.action, text: tagText }),
      stateEl, rm
    ]));
  });

  var todo = panel.items.filter(function (it) { return it.action !== 'reject'; });
  var ow = todo.filter(function (it) { return it.action === 'overwrite'; }).length;
  var add = todo.length - ow;
  $('dlgInfo').textContent = !todo.length ? '' : revise ? '교체 ' + ow + '개' + (add ? ', 추가 ' + add + '개' : '')
    : '올릴 파일 ' + todo.length + '개' + (ow ? ' (새 버전 ' + ow + ')' : '');

  // 소요시간: 올리기 전에 미리 입력 → 다 올라가면 시트에 자동 완료 처리 (수정본은 시트 기록 없음)
  var box = $('minutesBox');
  box.hidden = revise;
  var mins = minutesValue();
  $('minutesHint').textContent = mins
    ? '다 올라가면 협업 시트에 폴더 링크 · 작업완료 O · 소요시간 ' + mins + '분을 자동으로 기록합니다.'
    : '소요시간을 넣어야 올릴 수 있습니다. 다 올라가면 협업 시트에 자동으로 완료 처리됩니다.';

  var amb = isAmbiguous();
  var btn = $('dlgUpload');
  btn.disabled = !todo.length || amb || (!revise && !mins);
  // 어느 폴더로 / 무엇을 하는지 버튼에 바로 표시 — "인쇄용 폴더에 3개 올리기", "교체 3개 올리기"
  btn.textContent = !todo.length ? '올리기'
    : revise ? (ow ? '교체 ' + ow + '개' : '') + (ow && add ? ' · ' : '') + (add ? '추가 ' + add + '개' : '') + ' 올리기'
    : panel.task.purpose + ' 폴더에 ' + todo.length + '개 올리기';
  if (revise && panel.existingList) renderExisting(panel.existingList); // 교체될 원본 표시 갱신
  $('drop').classList.toggle('disabled', amb);
}

/** 국가 배지 — 같은 지점·용도가 국가만 다르게 여러 줄 있으므로 지점명 바로 앞에 색으로 */
function countryBadge(c) { return el('span', { cls: 'cbadge', style: '--shade:' + (SHADE[c] || 'var(--muted)'), text: c }); }

function taskLabel(t) {
  return t.country + ' ' + (t.branchFolder || t.branch) + ' ' + t.purpose + ' (' + t.eventLabel + ')';
}

/** [올리기]: 대기열에 넘기고 서랍은 바로 닫는다 */
function submitPanel() {
  var p = panel;
  if (!p || $('dlgUpload').disabled) return;
  var items = p.items.filter(function (it) { return it.action !== 'reject'; });
  if (!items.length) return;
  if (p.mode === 'upload' && !minutesValue()) { $('minutes').focus(); return; }
  if (p.mode === 'upload' && jobFor(p.key)) { toast('이 요청은 이미 올리는 중이거나 방금 완료 처리했습니다.'); return; }
  items.forEach(function (it) { it.queued = true; });
  var job = {
    id: ++jobSeq, mode: p.mode, task: p.task, key: p.key, designer: chosenDesigner,
    minutes: p.mode === 'upload' ? minutesValue() : '',
    targetId: p.mode === 'revise' ? p.targetId : null,
    items: items.map(function (it) { return { file: it.file, thumb: it.thumb, state: 'wait', progress: 0 }; }),
    state: 'queued', error: '', createdAt: Date.now()
  };
  jobs.push(job);
  closePanel();
  openQueue();
  renderQueue();
  if (view === 'todo' && current) render(current); // 행에 "올리는 중" 표시
  runJob(job);
}

// ───────────────────────── 업로드 대기열 (뒤에서 올리기 + 끝나면 자동 완료 처리) ─────────────────────────
var jobs = [], jobSeq = 0;
var ACTIVE = { queued: 1, preparing: 1, uploading: 1, completing: 1 };

/**
 * 이 요청의 작업: 진행 중 · 실패해서 손봐야 함 · 방금(1분 안) 끝남.
 * 방금 끝난 것도 포함 — 시트 기록 직후 목록이 새로 그려지기 전에 같은 요청을 또 여는 일 방지
 */
function jobFor(key) {
  for (var i = jobs.length - 1; i >= 0; i--) {
    var j = jobs[i];
    if (j.key === key && (j.state !== 'done' || Date.now() - j.doneAt < 60000)) return j;
  }
  return null;
}
function activeJobs() { return jobs.filter(function (j) { return ACTIVE[j.state]; }); }
function unfinishedJobs() { return jobs.filter(function (j) { return j.state !== 'done'; }); }

// 파일 전송 자리: 여러 요청이 동시에 올라가도 전체 동시 전송은 FILE_SLOTS 장까지 (회사 인터넷을 한꺼번에 막지 않게)
var FILE_SLOTS = 4, usedSlots = 0, slotWaiters = [];
function takeSlot() {
  if (usedSlots < FILE_SLOTS) { usedSlots++; return Promise.resolve(); }
  return new Promise(function (resolve) { slotWaiters.push(resolve); });
}
function giveSlot() {
  var next = slotWaiters.shift();
  if (next) next(); else usedSlots--;
}

// 서버 준비 호출(폴더 확인·생성)은 한 번에 하나씩 — 같은 회차 폴더를 두 요청이 동시에 만드는 일 방지
var prepChain = Promise.resolve();
function serialPrep(fn) {
  var p = prepChain.then(fn);
  prepChain = p.catch(function () {});
  return p;
}

/**
 * 작업 하나 처리: 준비(폴더 확인·생성) → 파일 전송 → (일반 요청이면) 시트 완료 처리.
 * 다시 시도할 때도 같은 함수: 이미 올라간 파일은 건너뛰고, 파일이 다 올라갔으면 시트 기록만 한다.
 */
function runJob(job) {
  var todo = job.items.filter(function (it) { return it.state !== 'done' && it.state !== 'skipped'; });
  job.error = '';
  if (!todo.length) return finishJob(job);
  todo.forEach(function (it) { it.state = 'wait'; it.error = ''; it.progress = 0; });
  job.state = 'preparing';
  renderQueue();
  var metas = todo.map(function (it) { return { name: it.file.name, size: it.file.size }; });
  return serialPrep(function () {
    return job.mode === 'revise'
      ? call('apiPrepareRevision', job.targetId, metas, job.designer)   // 수정본: 완료된 요청 폴더 (서버가 다시 확인)
      : call('apiPrepareUpload', job.key, metas, job.designer);
  }).then(function (prep) {
    var known = knownFiles[prep.targetId] || {};
    prep.plans.forEach(function (plan, i) {
      var it = todo[i];
      // 서버가 "새 파일"이라 해도, 이번 실행에서 이미 올린 같은 이름이면 그 파일의 새 버전으로 (드라이브 목록 지연 대비)
      if (plan.action === 'create' && known[it.file.name]) { plan.action = 'overwrite'; plan.fileId = known[it.file.name]; }
      it.action = plan.action; it.fileId = plan.fileId;
      if (plan.action === 'reject') { it.state = 'skipped'; it.error = plan.reason || '제외'; }
      if (plan.action === 'overwrite') remember(prep.targetId, it.file.name, plan.fileId);
    });
    job.targetId = prep.targetId;
    job.folderUrl = prep.folderUrl;
    if (prep.created && prep.created.length) job.created = prep.created;
    job.state = 'uploading';
    renderQueue();
    var sending = todo.filter(function (it) { return it.state === 'wait'; });
    return Promise.all(sending.map(function (it) {
      return takeSlot().then(function () {
        it.state = 'uploading'; scheduleQueue();
        var sentAt = Date.now();
        return uploadOne(it, prep.targetId, prep.token)
          .then(function (res) {
            recordSpeed('upload', Date.now() - sentAt, it.file.size);
            it.state = 'done'; it.progress = 1;
            if (it.action === 'create' && res && res.id) { it.fileId = res.id; remember(prep.targetId, it.file.name, res.id); }
          })
          .catch(function (e) { it.state = 'error'; it.error = e.message; })
          .then(function () { giveSlot(); scheduleQueue(); });
      });
    }));
  }).then(function () {
    var failed = job.items.filter(function (it) { return it.state === 'error'; }).length;
    if (failed) { job.state = 'failed'; job.error = failed + '장을 올리지 못했습니다'; renderQueue(); return; }
    return finishJob(job);
  }).catch(function (e) {
    job.state = 'failed'; job.error = '올릴 준비를 하지 못했습니다: ' + e.message;
    renderQueue();
  });
}

/** 파일이 모두 올라간 뒤: 일반 요청은 시트에 자동 완료 처리, 수정본은 바로 끝 */
function finishJob(job) {
  if (job.mode === 'revise') { job.state = 'done'; job.doneAt = Date.now(); renderQueue(); return Promise.resolve(); }
  job.state = 'completing';
  renderQueue();
  return call('apiComplete', job.key, job.targetId, job.minutes, job.designer)
    .then(function (r) {
      job.state = 'done'; job.doneAt = Date.now(); job.result = r;
      doneStale = true;   // 완료 탭은 다음에 열 때 새로 불러옴
      refreshSoon();      // 할 일 목록에서 빠지도록
      renderQueue();
    })
    .catch(function (e) {
      job.state = 'failed'; job.completeError = true;
      job.error = '파일은 다 올라갔지만 시트에 기록하지 못했습니다: ' + e.message;
      renderQueue();
    });
}

// 여러 건이 연달아 끝나도 목록은 한 번만 새로 불러옴
var refreshTimer = null;
function refreshSoon() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(function () { if (!activeJobs().some(function (j) { return j.state === 'completing'; })) load(); else refreshSoon(); }, 1200);
}

// ── 진행 패널 ──
var queueRaf = 0;
function scheduleQueue() { if (!queueRaf) queueRaf = requestAnimationFrame(function () { queueRaf = 0; renderQueue(); }); }
function openQueue() { $('queue').classList.remove('collapsed'); $('qHead').setAttribute('aria-expanded', 'true'); }

function jobProgress(job) {
  var total = 0, loaded = 0;
  job.items.forEach(function (it) {
    if (it.state === 'skipped') return;
    var size = it.file.size || 1;
    total += size;
    loaded += it.state === 'done' ? size : (it.progress || 0) * size;
  });
  return total ? loaded / total : 1;
}

function jobStatusText(job) {
  var sent = job.items.filter(function (it) { return it.state === 'done'; }).length;
  var all = job.items.filter(function (it) { return it.state !== 'skipped'; }).length;
  switch (job.state) {
    case 'queued': return '대기 중';
    case 'preparing': return job.mode === 'revise' ? '폴더 확인 중' : '폴더 확인 중' + (job.task.resolved && job.task.resolved.status === 'create' ? ' (새 폴더 만드는 중)' : '');
    // 전송은 끝났지만 드라이브 확인을 기다리는 동안 100%로 보이지 않게 (다 끝나야 100%)
    case 'uploading': return '올리는 중 ' + sent + '/' + all + '장 · ' + Math.min(sent === all ? 100 : 99, Math.round(jobProgress(job) * 100)) + '%';
    case 'completing': return '시트에 완료 처리 중';
    case 'done': return job.mode === 'revise' ? '수정본 ' + all + '장 올림' : '완료 · 시트 기록됨 (' + job.minutes + '분)';
    case 'failed': return job.error;
  }
  return '';
}

/** 목록 행에 붙는 짧은 상태 (자세한 사유는 진행 패널에) */
function jobRowText(job) {
  if (job.state === 'failed') return '확인 필요 · 왼쪽 아래 진행 상황';
  if (job.state === 'done') return job.mode === 'revise' ? '수정본 올림' : '완료 · 시트 기록됨';
  return jobStatusText(job);
}

function renderQueue() {
  var box = $('queue');
  var list = jobs.filter(function (j) { return j.state !== 'done' || Date.now() - j.doneAt < 60000 || j.keep; });
  box.hidden = !list.length;
  if (!list.length) return;
  var act = activeJobs().length, fail = jobs.filter(function (j) { return j.state === 'failed'; }).length;
  var sum = act ? '올리는 중 ' + act + '건' : fail ? '확인이 필요한 건 ' + fail + '건' : '모두 끝났습니다';
  if (act && fail) sum += ' · 확인 필요 ' + fail + '건';
  $('qSummary').textContent = sum;
  box.classList.toggle('has-fail', !!fail);
  box.classList.toggle('busy', !!act);

  var ul = $('qList');
  ul.innerHTML = '';
  list.slice().reverse().forEach(function (job) {
    var t = job.task;
    var bar = el('div', { cls: 'q-bar' }, [el('i', { style: 'width:' + Math.round((job.state === 'done' ? 1 : jobProgress(job)) * 100) + '%' })]);
    var actions = el('div', { cls: 'q-actions' });
    if (job.state === 'failed') {
      var retry = el('button', { cls: 'btn', type: 'button', text: job.completeError ? '시트 기록 다시' : '실패한 파일 다시' });
      retry.addEventListener('click', function () { job.completeError = false; runJob(job); });
      actions.appendChild(retry);
    }
    if (job.folderUrl && (job.state === 'done' || job.state === 'failed')) {
      actions.appendChild(el('a', { cls: 'q-link', href: job.folderUrl, target: '_blank', rel: 'noopener', text: '폴더 열기' }));
    }
    if (job.state === 'done') {
      var x = el('button', { cls: 'q-x', type: 'button', title: '목록에서 지우기', 'aria-label': '목록에서 지우기', text: '×' });
      x.addEventListener('click', function () { jobs.splice(jobs.indexOf(job), 1); renderQueue(); });
      actions.appendChild(x);
    }
    ul.appendChild(el('li', { cls: 'q-item st-' + job.state, style: '--shade:' + SHADE[t.country] }, [
      el('div', { cls: 'q-title' }, [el('i', { cls: 'q-dot' }), (job.mode === 'revise' ? '수정본 · ' : '') + t.country + ' ' + (t.branchFolder || t.branch) + ' ' + t.purpose,
        el('span', { cls: 'q-ev', text: t.eventLabel })]),
      bar,
      el('div', { cls: 'q-foot' }, [el('span', { cls: 'q-status', text: jobStatusText(job) }), actions])
    ]));
  });
  // 할 일 목록의 각 행에도 진행 상태
  Array.prototype.forEach.call(document.querySelectorAll('[data-jobkey]'), function (node) {
    var j = jobFor(node.getAttribute('data-jobkey'));
    node.textContent = j ? jobRowText(j) : '';
    node.classList.toggle('st-fail', !!j && j.state === 'failed');
  });
}

// 끝난 지 1분 지난 건은 진행 패널에서 저절로 빠짐
setInterval(function () { if (jobs.some(function (j) { return j.state === 'done'; })) renderQueue(); }, 15000);

function toast(msg) {
  var t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(function () { t.hidden = true; }, 4000);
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
    xhr.upload.onprogress = function (e) { if (e.lengthComputable) { it.progress = e.loaded / e.total; scheduleQueue(); } };
    xhr.onload = function () {
      if (xhr.status >= 200 && xhr.status < 300) { try { resolve(JSON.parse(xhr.responseText || '{}')); } catch (e) { resolve({}); } }
      else reject(new Error('업로드 실패 (' + xhr.status + ')' + shortErr(xhr.responseText)));
    };
    xhr.onerror = function () { reject(new Error('네트워크 오류')); };
    xhr.send(it.file);
  });
}
function shortErr(tx) { try { var m = JSON.parse(tx).error.message; return m ? ': ' + m : ''; } catch (e) { return ''; } }

// ───────────────────────── 폴더째 올리기 (여러 요청을 한 번에) ─────────────────────────
// 예전처럼 국가·지점 폴더를 통째로 놓으면 폴더 이름(지점/인쇄용·리사이징)으로 요청을 찾아 짝짓고,
// 확인 표에서 건별 소요시간만 넣으면 모두 대기열에 맡긴다. 짝짓기 규칙은 bulk.js (tests/bulk.test.js).
var bulk = null; // { groups, ignored }

/** 놓은 항목(폴더 포함) → [{ file, path }]. 폴더는 끝까지 펼친다 */
function readEntries(entries) {
  var out = [];
  function walk(entry, prefix) {
    if (!entry) return Promise.resolve();
    if (entry.isFile) {
      return new Promise(function (resolve) {
        entry.file(function (f) { out.push({ file: f, path: prefix + f.name }); resolve(); }, function () { resolve(); });
      });
    }
    var reader = entry.createReader(), all = [];
    // readEntries 는 한 번에 최대 100개씩 → 빈 배열이 올 때까지 반복
    return new Promise(function (resolve) {
      (function more() {
        reader.readEntries(function (batch) {
          if (!batch.length) { Promise.all(all.map(function (c) { return walk(c, prefix + entry.name + '/'); })).then(resolve); return; }
          all = all.concat(Array.prototype.slice.call(batch));
          more();
        }, function () { resolve(); });
      })();
    });
  }
  return Promise.all(entries.map(function (en) { return walk(en, ''); })).then(function () { return out; });
}

function bulkTasks() {
  return ((current && current.tasks) || []).filter(function (t) { return !jobFor(t.key); });
}

/**
 * 확인 표 열기.
 *  row 없음 : 남은 요청 전체에서 짝짓기 (빈 곳에 놓기 · [폴더째 올리기] 버튼)
 *  row 있음 : 요청 줄 위에 지점 폴더를 놓은 경우 — 그 요청과 국가·지점·이벤트·차수가 같은 요청(= 인쇄용/리사이징 짝)
 *             안에서만 짝짓고, 이름에 없는 단서는 그 줄에서 채운다.
 *             폴더·파일 이름에 용도가 없으면(이미지만 있는 폴더) false → 호출한 쪽이 기존처럼 그 요청 서랍을 연다
 */
function openBulk(entries, row) {
  if (!current) { toast('요청 목록을 불러온 뒤에 다시 놓아 주세요.'); return true; }
  if (!ensureFresh()) return true;
  var r, title = '폴더째 올리기';
  if (row) {
    var bk = BULK.branchKey(row.branchFolder || row.branch);
    var sib = bulkTasks().filter(function (x) {
      return x.country === row.country && BULK.branchKey(x.branchFolder || x.branch) === bk &&
        x.eventKey === row.eventKey && x.month === row.month && x.round === row.round;
    });
    r = BULK.groupEntries(entries, sib, { country: row.country, branch: bk, purpose: row.purpose, event: row.eventKey,
      round: row.round, month: row.month, yymm: row.yymm });
    var split = r.groups.some(function (g) { return g.ownPurpose && g.ownPurpose !== row.purpose; });
    if (!split) return false;
    title = row.country + ' ' + (row.branchFolder || row.branch) + ' · ' + row.eventLabel + ' — 인쇄용·리사이징 나눠 담기';
  } else {
    r = BULK.groupEntries(entries, bulkTasks());
  }
  cancelPick();
  if (!r.groups.length) { toast('놓은 폴더에 JPG·PNG 이미지가 없습니다.'); return true; }
  r.groups.forEach(function (g) { g.on = g.auto = !!g.key; g.minutes = ''; });
  r.title = title;
  bulk = r;
  $('bulkTitle').textContent = title;
  $('bulk').hidden = false;
  document.body.classList.add('bulk-open');
  renderBulk();
  var first = document.querySelector('#bulkList .b-row.on .b-min input');
  if (first) first.focus();
  return true;
}

function closeBulk() {
  bulk = null;
  $('bulk').hidden = true;
  document.body.classList.remove('bulk-open');
  flushRender(); // 표가 열려 있는 동안 미뤄 둔 새 목록 그리기
}

function bulkBlocker(g) {
  if (!g.key) return g.reason || '요청을 골라 주세요';
  var t = taskByKey(g.key);
  if (!t) return '목록에 없는 요청입니다 — 새로고침해 주세요';
  if (t.resolved && t.resolved.status === 'ambiguous') return '드라이브에 후보 폴더가 여러 개라 올릴 수 없습니다';
  if (jobFor(g.key)) return '이미 올리는 중인 요청입니다';
  if (BULK.conflicts(bulk.groups.filter(function (x) { return x.on; })).indexOf(g.id) >= 0) return '같은 요청을 두 폴더가 골랐습니다';
  return '';
}

function renderBulk() {
  if (!bulk) return;
  var groups = bulk.groups, ul = $('bulkList');
  var auto = groups.filter(function (g) { return g.auto; }).length;
  // 모든 폴더가 같은 바깥 폴더("중국작업/…") 안이면 줄마다 반복하지 않고 제목 아래 한 번만
  var root = groups[0].folder.split('/')[0];
  var shared = groups.length > 1 && groups.every(function (g) { return g.folder === root || g.folder.indexOf(root + '/') === 0; }) ? root + '/' : '';
  var unit = groups.some(function (g) { return g.split; }) ? '묶음 ' : '폴더 '; // 파일 이름으로 나뉘면 폴더 수가 아님
  $('bulkSub').textContent = (shared ? '「' + root + '」 안의 ' : '') + unit + groups.length + '개 중 ' + auto + '개를 요청과 자동으로 짝지었습니다' +
    (bulk.ignored ? ' · 이미지가 아닌 파일 ' + bulk.ignored + '개 제외' : '');
  ul.innerHTML = '';
  var tasks = bulkTasks();
  groups.forEach(function (g, idx) {
    var block = bulkBlocker(g);
    var t = g.key && taskByKey(g.key);
    var chk = el('input', { type: 'checkbox', 'aria-label': g.folder + ' 올리기' });
    chk.checked = g.on;
    chk.addEventListener('change', function () { g.on = chk.checked; renderBulk(); });

    // 요청 고르기: 후보가 있으면 후보만, 없으면 남은 요청 전체
    var pool = g.candidates.length ? tasks.filter(function (x) { return g.candidates.indexOf(x.key) >= 0; }) : tasks;
    var sel = el('select', { cls: 'b-sel', 'aria-label': g.folder + '을(를) 올릴 요청' });
    sel.appendChild(el('option', { value: '', text: g.candidates.length > 1 ? '요청 고르기 (후보 ' + g.candidates.length + '건)' : '요청 고르기' }));
    pool.forEach(function (x) {
      var o = el('option', { value: x.key, text: taskLabel(x) + ' · ' + shortDate(x.uploadDate) });
      if (x.key === g.key) o.selected = true;
      sel.appendChild(o);
    });
    sel.addEventListener('change', function () { g.key = sel.value || null; g.reason = g.key ? '' : '요청을 골라 주세요'; g.on = !!g.key; renderBulk(); });

    var min = el('input', { type: 'number', min: '1', step: '1', inputmode: 'numeric', 'aria-label': g.folder + ' 소요시간(분)' });
    min.value = g.minutes;
    min.addEventListener('input', function () { g.minutes = min.value.trim(); updateBulkFoot(); });
    // Enter = 다음 칸으로, 마지막 칸이면 맡기기
    min.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      var all = Array.prototype.slice.call(document.querySelectorAll('#bulkList .b-row.on .b-min input'));
      var next = all[all.indexOf(min) + 1];
      if (next) next.focus(); else submitBulk();
    });

    // 폴더·파일 이름에서 읽은 단서 ("영어 · 11월 1차 · 리사이징") — 한 폴더가 여러 요청으로 나뉘었을 때 구분
    var clue = BULK.describe(g.clues);
    var folder = g.folder === shared.slice(0, -1) ? '' : g.folder.slice(shared.length); // 바깥 폴더 자체면 빈 값
    // 한 폴더가 파일 이름 단서로 여러 요청에 나뉘었으면 단서("영어 · 12월 2차 · 리사이징")를 굵게, 폴더는 작게
    var label = g.split && clue ? clue : (folder || g.folder);
    var extra = [g.split && clue ? folder : clue, g.files.length + '장', g.dupes.length ? '같은 이름 ' + g.dupes.length + '개 제외' : '']
      .filter(Boolean).join(' · ');
    var tip = g.files.slice(0, 6).map(function (f) { return f.name; }).join('\n') + (g.files.length > 6 ? '\n… 외 ' + (g.files.length - 6) + '개' : '');
    ul.appendChild(el('li', { cls: 'b-row' + (g.on ? ' on' : '') + (g.on && block ? ' bad' : ''), style: t ? '--shade:' + SHADE[t.country] : '', 'data-idx': String(idx) }, [
      el('label', { cls: 'b-chk' }, [chk]),
      el('div', { cls: 'b-folder', title: tip }, [el('b', { text: label }), el('small', { text: extra })]),
      el('div', { cls: 'b-req' }, [sel, block && g.on ? el('small', { cls: 'b-why', text: block }) : !g.on && !g.key ? el('small', { cls: 'b-why', text: g.reason }) : null]),
      el('label', { cls: 'b-min' }, [min, '분'])
    ]));
  });
  updateBulkFoot();
}

function bulkReady() {
  var on = bulk.groups.filter(function (g) { return g.on; });
  var blocked = on.filter(function (g) { return bulkBlocker(g); });
  var noMin = on.filter(function (g) { return !(/^\d+$/.test(g.minutes) && +g.minutes >= 1); });
  return { on: on, blocked: blocked, noMin: noMin };
}

function updateBulkFoot() {
  if (!bulk) return;
  var s = bulkReady();
  var files = s.on.reduce(function (n, g) { return n + g.files.length; }, 0);
  $('bulkInfo').textContent = !s.on.length ? '올릴 폴더를 체크해 주세요'
    : s.blocked.length ? '확인이 필요한 줄 ' + s.blocked.length + '개 (빨간 줄)'
    : s.noMin.length ? '소요시간을 넣어 주세요 (' + s.noMin.length + '건 남음)'
    : '다 올라가면 건별로 시트에 자동 완료 처리됩니다';
  var go = $('bulkGo');
  go.disabled = !s.on.length || !!s.blocked.length || !!s.noMin.length;
  go.textContent = s.on.length ? s.on.length + '건 · ' + files + '장 맡기기' : '맡기기';
  Array.prototype.forEach.call(document.querySelectorAll('#bulkList .b-row'), function (li) {
    var g = bulk.groups[+li.getAttribute('data-idx')];
    li.classList.toggle('need-min', g.on && !g.minutes);
  });
}

function submitBulk() {
  if (!bulk || $('bulkGo').disabled) return;
  var s = bulkReady();
  s.on.forEach(function (g) {
    var t = taskByKey(g.key);
    jobs.push({
      id: ++jobSeq, mode: 'upload', task: t, key: t.key, designer: chosenDesigner, minutes: g.minutes, targetId: null,
      items: g.files.map(function (f) { return { file: f, thumb: '', state: 'wait', progress: 0 }; }),
      state: 'queued', error: '', createdAt: Date.now()
    });
  });
  var added = jobs.slice(-s.on.length);
  closeBulk();
  openQueue();
  renderQueue();
  if (view === 'todo' && current) render(current);
  toast(added.length + '건을 맡겼습니다. 다 올라가면 시트에 자동으로 완료 처리됩니다.');
  added.forEach(runJob); // 준비(폴더 확인)는 serialPrep 으로 한 건씩, 파일 전송은 FILE_SLOTS 만큼 동시에
}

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
  dropGuide(row, e);
});

/**
 * 끌고 있는 동안 안내: 브라우저는 "+복사"만 보여줘서 어디에 놓아야 하는지 알기 어렵다는 피드백.
 *  · 행이 아닌 곳 → 화면 전체가 받는 칸으로 바뀌고 "폴더째 올리기"
 *  · 요청 행 위   → 아래쪽에 "이 요청 하나에 담기 · 잠실 인쇄용 …" (+ 행 강조)
 *  · 열린 서랍 위 → 서랍의 받는 칸이 강조되므로 안내 숨김
 */
var guideKey = '';
function dropGuide(row, e) {
  var body = document.body;
  var onDrawer = panel && e.target.closest && e.target.closest('#drawer');
  var mode = bulk ? 'none' : onDrawer ? 'none' : row ? 'row' : 'free';
  var title = '', sub = '';
  if (mode === 'row') {
    var key = row.getAttribute('data-key');
    if (row.classList.contains('drow')) {
      var x = doneByKey(key);
      title = '수정본으로 올리기';
      sub = (x ? x.country + ' ' + (x.branchFolder || x.branch) + ' ' + x.purpose : '') + ' — 같은 이름은 새 버전으로 교체';
    } else {
      var t = taskByKey(key);
      title = '이 요청 하나에 담기';
      sub = [t ? taskLabel(t) : '', '폴더|안에 인쇄용·리사이징이 함께 있으면 같은 지점·차수 요청에 나눠 담기'];
    }
  } else if (mode === 'free') {
    title = '여기에 놓으세요';
    sub = ['폴더|폴더·파일 이름으로 요청을 찾아 한 번에 짝짓기 (인쇄용·리사이징 함께)',
      panel ? '이미지|지금 열린 요청에 추가' : '이미지|어느 요청에 올릴지 고르기'];
  }
  var k = mode + '|' + title + '|' + String(sub);
  if (k === guideKey) return;
  guideKey = k;
  body.classList.toggle('drag-free', mode === 'free');
  body.classList.toggle('drag-row', mode === 'row');
  $('dgTitle').textContent = title;
  var box = $('dgSub');
  box.innerHTML = '';
  // 여러 줄 안내: "폴더|설명" → [폴더] 설명
  (Array.isArray(sub) ? sub : [sub]).forEach(function (line) {
    var parts = String(line).split('|');
    box.appendChild(parts.length > 1 ? el('span', { cls: 'dg-line' }, [el('em', { text: parts[0] }), parts[1]]) : el('span', { text: line }));
  });
}
function endGuide() { guideKey = ''; document.body.classList.remove('drag-free', 'drag-row'); }
window.addEventListener('dragleave', function (e) {
  if (!hasFiles(e)) return;
  if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('dragging'); clearTargets(); endGuide(); }
});
window.addEventListener('drop', function (e) {
  e.preventDefault(); // 브라우저가 이미지를 열어버리지 않도록
  dragDepth = 0;
  document.body.classList.remove('dragging');
  clearTargets();
  endGuide();
  if (!hasFiles(e) || !e.dataTransfer.files.length) return;
  var row = rowAt(e);
  // 폴더가 섞여 있으면: 요청 행 위 = 그 요청에 폴더 속 이미지를 모두, 그 밖 = 폴더째 올리기(여러 요청 짝짓기)
  // (항목 목록은 drop 이벤트 안에서만 읽을 수 있어 여기서 바로 꺼내 둔다)
  var entries = Array.prototype.map.call(e.dataTransfer.items || [], function (it) { return it.webkitGetAsEntry ? it.webkitGetAsEntry() : null; })
    .filter(Boolean);
  if (entries.some(function (en) { return en.isDirectory; })) {
    var rowKey = row && row.getAttribute('data-key'), isDone = row && row.classList.contains('drow');
    readEntries(entries).then(function (list) {
      if (!rowKey) { if (view === 'done') showView('todo'); openBulk(list); return; }
      var imgs = list.map(function (x) { return x.file; }).filter(function (f) { return ALLOWED.test(f.name); });
      if (!imgs.length) { toast('놓은 폴더에 JPG·PNG 이미지가 없습니다.'); return; }
      if (isDone) { var x = doneByKey(rowKey); if (x) openRevision(x, imgs); return; }
      var t = taskByKey(rowKey);
      if (!t) return;
      // 폴더 안에 인쇄용·리사이징이 함께 있으면 같은 지점·차수의 두 요청으로 나눠 확인 표, 아니면 이 요청 서랍
      if (!jobFor(t.key) && openBulk(list, t)) return;
      cancelPick(); openPanel(t, imgs);
    });
    return;
  }
  if (bulk) return; // 확인 표가 열려 있는 동안 낱장은 받지 않음
  var files = Array.prototype.slice.call(e.dataTransfer.files);
  if (row) {                                   // ① 요청 행 위
    var t = taskByKey(row.getAttribute('data-key'));
    if (row.classList.contains('drow')) { var x = doneByKey(row.getAttribute('data-key')); if (x) openRevision(x, files); } // 완료 행 → 수정본
    else if (t) { cancelPick(); openPanel(t, files); }
  } else if (panel) {                          // ② 서랍이 열려 있으면 어디든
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
      if (panel) addFiles(files);
      else { showView('todo'); startPick(files); }
    });
  });
}

// ───────────────────────── 이벤트 ─────────────────────────
$('refresh').addEventListener('click', function () { if (view === 'done') loadDone(); else load(); });
$('tabTodo').addEventListener('click', function () { showView('todo'); });
$('tabDone').addEventListener('click', function () { showView('done'); });
$('settings').addEventListener('click', function () {
  toggleMenu(false);
  // 서버 연결을 바꾸면 올리는 중인 작업의 연결이 끊기므로, 대기열이 끝난 뒤에만
  if (activeJobs().length) { toast('올리는 중인 작업이 끝난 뒤에 서버 연결 설정을 바꿀 수 있습니다.'); openQueue(); return; }
  closePanel(); current = null; showSetup();
});
$('acct').addEventListener('click', function (e) { e.stopPropagation(); toggleMenu(); });
$('acctMenu').addEventListener('click', function (e) { e.stopPropagation(); });
document.addEventListener('click', function () { toggleMenu(false); });
$('menuCheck').addEventListener('click', function () { toggleMenu(false); bridge ? checkAccount() : connect(); });
$('menuGoogle').addEventListener('click', function () { toggleMenu(false); });
// 다른 창(구글 계정 전환 등)에서 돌아오면 5분 넘게 지났을 때만 다시 확인
window.addEventListener('focus', function () {
  if (bridge && (!account.checkedAt || Date.now() - account.checkedAt > RECHECK_MS)) checkAccount();
});
$('dlgClose').addEventListener('click', closePanel);
$('dlgCancel').addEventListener('click', closePanel);
$('dlgUpload').addEventListener('click', submitPanel);
$('minutes').addEventListener('input', function () { if (panel) renderPanel(); });
$('minutes').addEventListener('keydown', function (e) { if (e.key === 'Enter') submitPanel(); }); // 소요시간 넣고 Enter = 올리기
$('qHead').addEventListener('click', function () {
  var q = $('queue'), collapsed = q.classList.toggle('collapsed');
  $('qHead').setAttribute('aria-expanded', String(!collapsed));
});
document.addEventListener('keydown', function (e) {
  if (e.key !== 'Escape') return;
  if (!$('acctMenu').hidden) toggleMenu(false);
  else if (bulk) closeBulk();
  else if (picked) cancelPick(); else closePanel();
});
$('fileInput').addEventListener('change', function () { addFiles(this.files); this.value = ''; });
// [폴더째 올리기] 버튼 → 폴더 선택 창 (폴더 하나를 고르면 그 안의 지점 폴더들을 모두)
$('dirInput').addEventListener('change', function () {
  var list = Array.prototype.map.call(this.files, function (f) { return { file: f, path: f.webkitRelativePath || f.name }; });
  this.value = '';
  if (list.length) openBulk(list);
});
$('bulkClose').addEventListener('click', closeBulk);
$('bulkCancel').addEventListener('click', closeBulk);
$('bulkGo').addEventListener('click', submitBulk);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
$('ver').textContent = 'v' + CLIENT_VERSION;
chosenDesigner = store('designer'); // 이 PC에서 마지막으로 고른 디자이너
connect();

// 올리는 중이거나 손봐야 하는(실패) 작업이 있으면 앱 창을 닫기 전에 브라우저가 한 번 확인 — 창을 닫으면 업로드가 멈춤
window.addEventListener('beforeunload', function (e) {
  if (unfinishedJobs().length) { e.preventDefault(); e.returnValue = ''; }
});
