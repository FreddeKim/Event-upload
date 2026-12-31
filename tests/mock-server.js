// 실행: node tests/mock-server.js [port] [--week] [--old-server]
// 로컬 브라우저에서 업로드 → 완료 처리 → 다음 요청 흐름 전체를 시험하기 위한 가짜 서버.
// 시트·폴더·파일 상태를 메모리에 유지하므로 실제처럼 "완료하면 목록에서 빠지고, 만든 폴더는 다음 요청에 재사용"된다.
//   --week        1주치 리허설 데이터 (5개국 × 3지점 × 2용도 = 30건, 2차 회차 폴더 전부 없음)
//   --old-server  서버가 옛 버전인 상황 (버전 경고 확인용)
//
//  - GET  /                      : Index.html + google.script.run 스텁 (Core.gs 를 브라우저에서 그대로 사용)
//  - GET  /api/tasks             : apiGetTasks 와 같은 결과 (메모리 시트·드라이브 기준)
//  - GET  /api/files?id=         : apiListFiles
//  - POST /api/prepare           : apiPrepareUpload (없는 폴더 생성 포함)
//  - POST /api/complete          : apiComplete (기입 + 기입 후 검증)
//  - POST /upload/drive/v3/files : resumable 세션 시작 (새 파일)
//  - PATCH /upload/drive/v3/files/:id : resumable 세션 시작 (새 버전)
//  - PUT  /session/:sid          : 파일 본문 수신. 파일명에 'fail' 이 들어가면 첫 시도는 500
//  - GET  /log, /sheet           : 검증용 (받은 업로드 기록, 시트 상태)
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { loadCore, sheetValues, makeDrive, TREE, weekSheetValues, WEEK_TREE, domesticValues, DOMESTIC_TREE } = require('./fixtures');

const args = process.argv.slice(2);
const PORT = +(args.find(a => /^\d+$/.test(a)) || 8766);
const WEEK = args.includes('--week');
const OLD_SERVER = args.includes('--old-server');
const READ_ONLY = args.includes('--readonly'); // 회사 시트 읽기 전용 상황
const root = path.join(__dirname, '..');
const CORE = loadCore();
const DESIGNER = '김준우';
const CODE_VERSION = (fs.readFileSync(path.join(root, 'src', 'Code.gs'), 'utf8').match(/CODE_VERSION = '([^']+)'/) || [])[1];

// 메모리 상태
const sheet = WEEK ? weekSheetValues() : sheetValues();
const drive = makeDrive(WEEK ? WEEK_TREE : TREE);
const domestic = domesticValues(), homeDrive = makeDrive(DOMESTIC_TREE); // 국내 업무 (보기 전용)
const files = {}; // folderId → [{id, name}]

function tasks(designer) {
  const who = CORE.resolveDesigner(sheet, designer || '', '', {}, DESIGNER);
  const data = CORE.buildTaskList(sheet, who);
  data.tasks.forEach(t => { t.resolved = CORE.resolvePath(t, drive.rootId, drive.listChildren); });
  const home = CORE.buildOtherList(domestic, who, true, '2026-01-01');
  home.items.forEach(t => { t.resolved = CORE.resolveDomestic(t, 'ROOT', homeDrive.listChildren, { cafe_date: 'date', cafe_branch: 'branch' }[t.account] || ''); });
  const abroad = CORE.buildOtherList(sheet, who, false, '2026-01-01');
  Object.assign(data, { others: abroad.items.concat(home.items), othersOld: home.old + abroad.old, domesticGid: 7 });
  return Object.assign(data, {
    readOnly: READ_ONLY, designer: who, designers: CORE.listDesigners(sheet), sheetUrl: 'https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit', sheetGid: 0, loadedAt: new Date().toTimeString().slice(0, 8),
    versions: OLD_SERVER ? { code: '2026.11.20-1', core: null } : { code: CODE_VERSION, core: CORE.VERSION },
  });
}

if (!WEEK) {
  // 12행(일본 잠실 인쇄용) 대상 폴더에 이미 page_02.jpg 가 있다고 가정 → 덮어쓰기 확인용
  const t12 = tasks().tasks.find(t => t.row === 12);
  files[t12.resolved.targetId] = [{ id: 'EXIST_P02', name: 'page_02.jpg' }];
}

const coreSrc = fs.readFileSync(path.join(root, 'src', 'Core.gs'), 'utf8');
const runStub = `
<script>
window.google = { script: {} };
Object.defineProperty(google.script, 'run', { get: function () {
  var ok, fail;
  function api(method, url, body) {
    fetch(url, { method: method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
      .then(function (res) { return res.json(); })
      .then(function (j) { if (j && j.error) fail(new Error(j.error)); else ok(j); })
      .catch(function (e) { fail(e); });
  }
  var r = {
    withSuccessHandler: function (f) { ok = f; return r; },
    withFailureHandler: function (f) { fail = f; return r; },
    apiGetTasks: function (d) { api('GET', '/api/tasks?designer=' + encodeURIComponent(d || '')); },
    apiWhoAmI: function () { api('GET', '/api/whoami'); },
    apiGetCompleted: function (days, d) { api('GET', '/api/completed?days=' + (days || 30) + '&designer=' + encodeURIComponent(d || '')); },
    apiListFiles: function (id) { api('GET', '/api/files?id=' + encodeURIComponent(id || '')); },
    apiPrepareUpload: function (key, metas, d) { api('POST', '/api/prepare', { key: key, metas: metas, designer: d }); },
    apiPrepareRevision: function (folderId, metas, d) { api('POST', '/api/prepare-revision', { folderId: folderId, metas: metas, designer: d }); },
    apiComplete: function (key, folderId, minutes, d) { api('POST', '/api/complete', { key: key, folderId: folderId, minutes: minutes, designer: d }); }
  };
  return r;
}});
</script>`;
const stub = `<script>${coreSrc}</script>` + runStub;

function page() {
  return fs.readFileSync(path.join(root, 'src', 'Index.html'), 'utf8')
    .replace("'https://www.googleapis.com/upload/drive/v3/files'", "'/upload/drive/v3/files'")
    .replace('<script>', stub + '\n<script>');
}

// ── PWA + 가짜 연결 다리 ──
// PWA: http://127.0.0.1:PORT/pwa/  웹앱 주소로 http://127.0.0.1:PORT/exec 를 넣으면
// 바깥 창(127.0.0.1) 안의 안쪽 창(localhost) 에 실제 src/Bridge.html 이 뜨고, google.script.run 만 위 가짜로 바뀐다.
function bridgeInner() {
  return fs.readFileSync(path.join(root, 'src', 'Bridge.html'), 'utf8')
    .replace('<?!= JSON.stringify(origins) ?>', JSON.stringify(['http://127.0.0.1:' + PORT]))
    .replace('<?!= JSON.stringify(version) ?>', JSON.stringify(OLD_SERVER ? '2026.11.20-1' : CODE_VERSION))
    .replace('<script>', runStub + '\n<script>');
}
const PWA_TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
function pwaFile(p) {
  const file = path.join(root, 'pwa', path.normalize(p.replace(/^\/pwa\/?/, '') || 'index.html'));
  if (!file.startsWith(path.join(root, 'pwa')) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return null;
  let body = fs.readFileSync(file);
  if (file.endsWith('config.js')) body = body.toString().replace("'https://www.googleapis.com/upload/drive/v3/files'", "'/upload/drive/v3/files'");
  return { body, type: PWA_TYPES[path.extname(file)] || 'application/octet-stream' };
}

const sessions = {};
const session = { email: 'tester@daplan.com', loggedOut: false, listLagMs: 0 }; // 가짜 로그인 상태 · listLagMs: 드라이브 목록 지연 흉내
// 실제 드라이브처럼 방금 만든 파일이 목록에 늦게 나타나는 상황 (중복 업로드 재현용)
const listed = folderId => (files[folderId] || []).filter(f => !session.listLagMs || !f.at || Date.now() - f.at > session.listLagMs).map(f => ({ id: f.id, name: f.name }));
const log = [];
const failedOnce = new Set();
let seq = 0;

function readBody(req) {
  return new Promise(resolve => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
  });
}
const delay = ms => new Promise(r => setTimeout(r, ms));

async function handler(req, res) {
  const url = new URL(req.url, 'http://x');
  const send = (code, body, headers = {}) => {
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', ...headers });
    res.end(typeof body === 'string' ? body : JSON.stringify(body));
  };
  const json = async () => JSON.parse((await readBody(req)).toString() || '{}');

  if (req.method === 'GET' && url.pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(page());
  }
  if (req.method === 'GET' && url.pathname.startsWith('/pwa')) {
    const f = pwaFile(url.pathname);
    if (!f) return send(404, { error: 'not found' });
    res.writeHead(200, { 'Content-Type': f.type, 'Cache-Control': 'no-cache' });
    return res.end(f.body);
  }
  if (req.method === 'GET' && url.pathname === '/exec') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(`<!doctype html><iframe src="http://localhost:${PORT}/bridge-inner"></iframe>`);
  }
  if (req.method === 'GET' && url.pathname === '/bridge-inner') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(bridgeInner());
  }
  // 로그인 상태 흉내: POST /test/account {email} 또는 {loggedOut:true}
  if (req.method === 'POST' && url.pathname === '/test/account') { Object.assign(session, await json()); return send(200, session); }
  if (req.method === 'GET' && url.pathname === '/api/whoami') {
    await delay(100);
    if (session.loggedOut) return send(200, { error: 'Authorization is required to perform that action.' });
    return send(200, { email: session.email, domain: session.email.split('@')[1], versions: {}, token: 'MOCK_TOKEN' });
  }
  if (req.method === 'GET' && url.pathname === '/log') return send(200, log);
  if (req.method === 'GET' && url.pathname === '/sheet') return send(200, sheet.slice(10));

  // ── Code.gs 대역 (Apps Script 왕복 지연 흉내) ──
  if (req.method === 'GET' && url.pathname === '/api/tasks') {
    await delay(200);
    try { return send(200, tasks(url.searchParams.get('designer'))); } catch (e) { return send(200, { error: e.message }); }
  }
  if (req.method === 'GET' && url.pathname === '/api/completed') {
    await delay(200);
    const days = Math.max(1, +url.searchParams.get('days') || 30);
    const since = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
    const who = CORE.resolveDesigner(sheet, url.searchParams.get('designer') || '', '', {}, DESIGNER);
    return send(200, Object.assign(CORE.buildCompletedList(sheet, who, since), { days }));
  }
  if (req.method === 'GET' && url.pathname === '/api/files') { await delay(100); return send(200, listed(url.searchParams.get('id'))); }

  // 수정본: 실제 apiPrepareRevision 과 같이 완료된 요청 폴더인지 확인 후 같은 이름 = 새 버전
  if (req.method === 'POST' && url.pathname === '/api/prepare-revision') {
    const { folderId, metas, designer } = await json();
    await delay(200);
    const who = CORE.resolveDesigner(sheet, designer || '', '', {}, DESIGNER);
    if (!CORE.isCompletedFolder(sheet, who, folderId)) return send(200, { error: '완료된 요청의 폴더가 아닙니다. 완료 탭을 새로고침한 뒤 다시 시도해 주세요.' });
    return send(200, { targetId: folderId, folderUrl: 'https://drive.google.com/drive/folders/' + folderId, created: [],
      plans: CORE.planUploads(metas || [], listed(folderId)), token: 'MOCK_TOKEN' });
  }
  if (req.method === 'POST' && url.pathname === '/api/prepare') {
    const { key, metas, designer } = await json();
    await delay(300);
    const t = tasks(designer).tasks.find(x => x.key === key);
    if (!t) return send(200, { error: '요청을 찾을 수 없습니다. 이미 완료됐거나 시트 내용이 바뀌었을 수 있습니다 — 새로고침 해 주세요.' });
    const r = CORE.resolvePath(t, drive.rootId, drive.listChildren);
    if (r.status === 'ambiguous') return send(200, { error: '중복 폴더가 있어 업로드할 수 없습니다' });
    let targetId = r.targetId;
    const created = [];
    if (r.status === 'create') {
      let parent = r.lastExistingId;
      for (const name of CORE.foldersToCreate(r)) { parent = drive.createFolder(parent, name); created.push(name); }
      targetId = parent;
    }
    return send(200, {
      targetId, folderUrl: 'https://drive.google.com/drive/folders/' + targetId, created,
      plans: CORE.planUploads(metas || [], listed(targetId)), token: 'MOCK_TOKEN',
    });
  }

  // 실제 apiComplete 와 같은 순서: planCompletion → 기입 → verifyCompletion
  if (req.method === 'POST' && url.pathname === '/api/complete') {
    const { key, folderId, minutes, designer } = await json();
    if (session.completeFailOnce) { session.completeFailOnce = false; return send(200, { error: '테스트용 시트 기록 실패' }); }
    await delay(300);
    const folderUrl = 'https://drive.google.com/drive/folders/' + folderId;
    try {
      const before = sheet.map(row => [...row]);
      const plan = CORE.planCompletion(sheet, key, CORE.resolveDesigner(sheet, designer || '', '', {}, DESIGNER), folderUrl, minutes);
      plan.writes.forEach(w => { sheet[w.row - 1][w.col - 1] = String(w.value); });
      const check = CORE.verifyCompletion(before, sheet, key, folderUrl);
      if (!check.ok) return send(200, { error: '기록 후 확인에 실패했습니다: ' + check.wrongRows.join(', ') });
      return send(200, { row: check.row, writtenRow: plan.row, folderUrl, minutes: plan.writes[2].value });
    } catch (e) {
      return send(200, { error: e.message });
    }
  }

  // ── Drive API 대역 ──
  const m = url.pathname.match(/^\/upload\/drive\/v3\/files(?:\/([^/]+))?$/);
  if (m && (req.method === 'POST' || req.method === 'PATCH')) {
    if (req.headers.authorization !== 'Bearer MOCK_TOKEN') return send(401, { error: { message: 'bad token' } });
    if (url.searchParams.get('uploadType') !== 'resumable') return send(400, { error: { message: 'uploadType' } });
    if (url.searchParams.get('supportsAllDrives') !== 'true') return send(400, { error: { message: 'supportsAllDrives' } });
    const meta = await json();
    if (req.method === 'POST' && (!meta.name || !meta.parents)) return send(400, { error: { message: 'meta' } });
    if (req.method === 'PATCH' && (meta.name || meta.parents)) return send(400, { error: { message: 'patch must not move/rename' } });
    const sid = 's' + (++seq);
    sessions[sid] = { method: req.method, fileId: m[1] || null, name: meta.name || null, parent: meta.parents && meta.parents[0] };
    return send(200, '', { Location: '/session/' + sid });
  }

  const s = url.pathname.match(/^\/session\/(\w+)$/);
  if (s && req.method === 'PUT') {
    const sess = sessions[s[1]];
    if (!sess) return send(404, { error: { message: 'no session' } });
    const body = await readBody(req);
    if (session.putDelayMs) await delay(session.putDelayMs); // 느린 업로드 흉내 (백그라운드 대기열 시험용)
    const label = sess.name || sess.fileId;
    if (/fail/.test(label) && !failedOnce.has(label)) {
      failedOnce.add(label);
      return send(500, { error: { message: '테스트용 실패' } });
    }
    const id = sess.fileId || ('NEWFILE_' + seq);
    if (!sess.fileId) (files[sess.parent] = files[sess.parent] || []).push({ id, name: sess.name, at: Date.now() });
    log.push({ op: sess.method === 'PATCH' ? 'new-version' : 'create', id, name: sess.name, parent: sess.parent,
      bytes: body.length, contentType: req.headers['content-type'], at: Date.now() });
    return send(200, { id, name: sess.name || label });
  }

  send(404, { error: { message: 'not found' } });
}

// 127.0.0.1(IPv4) 과 ::1(IPv6 localhost) 양쪽에서 받는다 — 가짜 다리의 안쪽 창이 'localhost' 주소를 쓰기 때문 (외부 접속은 받지 않음)
http.createServer(handler).listen(PORT, '127.0.0.1', () =>
  console.log('mock server http://127.0.0.1:' + PORT + (WEEK ? ' [week]' : '') + (OLD_SERVER ? ' [old-server]' : '') +
    '  ·  PWA http://127.0.0.1:' + PORT + '/pwa/ (웹앱 주소 http://127.0.0.1:' + PORT + '/exec)'));
http.createServer(handler).listen(PORT, '::1').on('error', () => { /* IPv6 없으면 무시 */ });
