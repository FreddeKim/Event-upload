/**
 * api.js — 서버 연결
 * 연결 다리(bridge-client.js)를 통한 서버 호출 call() + 요청 종류별 속도 기록 + 연결 시작(connect).
 *
 * 화면 파일은 모듈 도구 없이 <script> 순서대로 읽힌다 (index.html). 함수는 파일끼리 공유되고, 함께 쓰는 상태는 state.js 의 S 에 있다.
 */

function call(fn) {
  var args = Array.prototype.slice.call(arguments, 1);
  if (!S.bridge) return Promise.reject(new Error('서버에 연결되어 있지 않습니다 — 연결 설정을 확인해 주세요.'));
  var t0 = Date.now();
  return S.bridge.call.apply(S.bridge, [fn].concat(args)).then(function (r) { recordSpeed(fn, Date.now() - t0); return r; });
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
        tm.listCalls + '회 ' + sec(tm.driveMs) + ', 캐시 ' + tm.listCacheHits + '회' + (tm.driveApi && tm.sheetsApi !== false ? '' : ', 느린 방식');
    }
    lines.push(line);
  });
  $('ver').title = lines.join('\n');
}

function connect() {
  var url = store('execUrl') || DEFAULT_EXEC_URL;
  if (!url) return showSetup();
  if (!S.current) { setState('회사 계정으로 연결하는 중…'); showSnapshot(); }
  if (S.bridge && S.bridge.frame) S.bridge.frame.remove();
  S.bridge = null;
  var local = /^http:\/\/(127\.0\.0\.1|localhost)/.test(url);
  PopupBridge.connect(url, local ? { allowOrigin: LOCAL_ORIGIN } : {})
    // 계정 확인과 업무 목록은 서로 상관없으므로 동시에 (예전엔 계정 확인이 끝나야 목록을 요청해 왕복 1번만큼 늦었음)
    .then(function (b) { S.bridge = b; $('refresh').disabled = false; checkAccount(); return load(); })
    .catch(function (e) {
      if (e.frame) e.frame.remove();
      setAccount({ state: 'fail', error: e.message });
      showSetup(e.code === 'TIMEOUT'
        ? '서버가 응답하지 않습니다. 웹앱을 새 버전으로 배포했는지, 크롬에 회사 계정(@daplan.com)으로 로그인되어 있는지 확인해 주세요.'
        : e.message);
    });
}
