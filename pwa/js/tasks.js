/**
 * tasks.js — 업무 목록 데이터
 * 목록 불러오기(load)·지난 목록 먼저 보여 주기·창으로 돌아오면 새로고침·입력 중 다시 그리기 미루기·버전 확인.
 * 현재 목록은 S.current (state.js). 바꾸는 곳은 이 파일뿐.
 *
 * 화면 파일은 모듈 도구 없이 <script> 순서대로 읽힌다 (index.html). 함수는 파일끼리 공유되고, 함께 쓰는 상태는 state.js 의 S 에 있다.
 */

function setState(msg, isError) {
  var list = $('list');
  list.innerHTML = '';
  list.appendChild(el('div', { cls: 'state' + (isError ? ' error' : ''), text: msg }));
}

var loadSeq = 0, lastLoadAt = 0;
var SLOW_MS = 30000; // 이만큼 기다려도 답이 없으면 안내하고 새로고침 버튼을 풀어 줌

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
  render(S.current);
}

function flushRender() { if (pendingRender && S.current) setTimeout(function () { if (pendingRender) renderWhenFree(); }, 0); }

document.addEventListener('focusout', flushRender);

// ── 창으로 돌아오면 목록 새로고침: 마지막으로 불러온 지 3분이 넘었을 때만 조용히 (시트에서 바뀐 내용 반영) ──
var AUTO_REFRESH_MS = 3 * 60 * 1000;

function refreshOnReturn() {
  if (document.hidden || !S.bridge || !S.current || S.current.stale || $('refresh').disabled) return;
  if (Date.now() - lastLoadAt < AUTO_REFRESH_MS) return;
  load();
  markDoneStale();
  if (S.view === 'done' && !busyTyping()) loadDone();
}

window.addEventListener('focus', refreshOnReturn);

document.addEventListener('visibilitychange', refreshOnReturn);

function load() {
  $('refresh').disabled = true;
  if (!S.current) setState('협업 시트와 드라이브 폴더를 확인하는 중…');
  else if (S.current.stale) render(S.current);           // "새로 불러오는 중" 표시
  var seq = ++loadSeq, t0 = Date.now();
  if (S.current) S.current.slow = false;
  // 시트가 늦으면 보던 목록을 그대로 두고 알린다. 요청은 끊지 않으므로 늦게라도 오면 그때 바꿔 끼움
  var slow = setTimeout(function () {
    if (seq !== loadSeq) return;
    $('refresh').disabled = false; lastLoadAt = Date.now();
    if (!S.current) { if (S.view === 'todo') setState('시트 응답이 늦습니다. 도착하면 바로 보여 드립니다. 오래 걸리면 새로고침해 주세요.'); }
    else if (S.current.stale) { S.current.slow = true; renderWhenFree(); }
    else toast('시트 응답이 늦습니다. 지금 목록을 그대로 두고, 도착하면 바꿉니다.');
  }, SLOW_MS);
  return call('apiGetTasks', S.designer)
    .then(function (r) {
      clearTimeout(slow);
      if (seq !== loadSeq) return;                      // 더 나중에 부른 요청이 있으면 그 결과를 씀
      $('refresh').disabled = false; setTasks(r); lastLoadAt = Date.now();
      showTiming(r.timing, Date.now() - t0);
      saveSnapshot(r);
      // 완료 처리가 끝난 요청은 시트에서 빠졌으니 대기열 기록도 행과 연결을 끊음 (목록에서 자연히 사라짐)
      renderWhenFree();
    })
    .catch(function (e) {
      clearTimeout(slow);
      if (seq !== loadSeq) return;
      $('refresh').disabled = false;
      if (S.current && S.current.stale) { S.current.loadError = e.message; render(S.current); return; } // 지난 목록은 그대로 두고 알림
      if (S.view === 'todo') setState('불러오지 못했습니다: ' + e.message, true);
    });
}

// ── 지난 목록 먼저 보여 주기: 앱을 열면 서버 응답(수 초)을 기다리지 않고 직전 목록을 바로 표시 ──
// 지난 목록이 보이는 동안에는 올리기를 막는다 (그사이 시트가 바뀌었을 수 있음). 새 목록이 오면 바꿔 끼움.
var SNAPSHOT_KEY = 'lastTasks';

function saveSnapshot(r) {
  try { store(SNAPSHOT_KEY, JSON.stringify({ designer: S.designer || '', at: Date.now(), data: r })); } catch (e) { /* 저장 공간 부족 등 — 무시 */ }
}

function showSnapshot() {
  var snap = null;
  try { snap = JSON.parse(store(SNAPSHOT_KEY) || 'null'); } catch (e) { snap = null; }
  if (!snap || !snap.data || (snap.designer || '') !== (S.designer || '')) return;
  if (Date.now() - snap.at > 7 * 24 * 3600 * 1000) return;     // 일주일 넘은 건 보여주지 않음
  snap.data.stale = true;
  snap.data.staleAt = snap.at;
  setTasks(snap.data);
  render(S.current);
}

/** 지난 목록을 보고 있으면 안내하고 false (올리기·폴더째 올리기 막기) */
function ensureFresh() {
  if (!S.current || !S.current.stale) return true;
  toast('최신 업무 목록을 불러오는 중입니다. 잠시 후 다시 해 주세요.');
  return false;
}

/** 읽기 전용(회사 시트 확인 중)이면 안내하고 false. 서버도 같은 기준으로 거절한다 (Code.gs assertWritable_) */
function ensureWritable() {
  if (!S.current || !S.current.readOnly) return true;
  toast('지금은 읽기 전용입니다. 올리기와 시트 기록이 막혀 있습니다.');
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

// 브라우저 캐시(GitHub Pages는 10분 보관)를 건너뛰고 화면 파일을 새로 받은 뒤 다시 열기
function applyNewShell() {
  // 화면 파일 목록은 지금 페이지가 읽은 <script>에서 가져온다 (파일을 나누거나 더해도 여기를 고칠 필요 없음)
  var scripts = Array.prototype.map.call(document.scripts, function (x) { return x.getAttribute('src'); }).filter(Boolean);
  var files = ['./', 'index.html', 'app.css', 'sw.js'].concat(scripts);
  var reg = 'serviceWorker' in navigator ? navigator.serviceWorker.getRegistration().then(function (r) { return r && r.update(); }) : Promise.resolve();
  Promise.all(files.map(function (f) { return fetch(f, { cache: 'reload' }).catch(function () {}); }).concat([reg.catch(function () {})]))
    .then(function () { location.reload(); });
}
