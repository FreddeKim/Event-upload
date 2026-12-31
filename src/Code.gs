/**
 * Code.gs — Apps Script 진입점 (웹앱 + 클라이언트 호출용 API)
 * 시트/드라이브 접근은 여기서만 하고, 해석 로직은 Core.gs 에 맡긴다.
 */
// 배포 버전 — Core.gs 의 VERSION, Index.html 의 CLIENT_VERSION 과 항상 같게
var CODE_VERSION = '2026.12.31-4';

function doGet(e) {
  // PWA 연결 다리: 웹앱URL?bridge=1 — PWA 화면 안에 숨은 iframe 으로 뜬다
  if (e && e.parameter && e.parameter.bridge) {
    var origins = getConfig().PWA_ORIGINS;
    if (!origins) throw new Error('Config.gs가 이전 버전입니다 (PWA_ORIGINS 설정 없음) — Config.gs를 최신으로 붙여넣고 새 버전으로 배포해 주세요.');
    var t = HtmlService.createTemplateFromFile('Bridge');
    t.origins = origins.split(',').map(function (s) { return s.trim(); }).filter(String);
    t.version = CODE_VERSION;
    return t.evaluate()
      .setTitle('popup-bridge')
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL); // 다른 주소(PWA) 안에 띄우기 허용
  }
  return HtmlService.createTemplateFromFile('Index')
    .evaluate()
    .setTitle('이벤트 업로드')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/** PWA 연결 확인용: 누구 계정으로 실행되는지 + 서버 버전 */
function apiWhoAmI() {
  var email = Session.getActiveUser().getEmail();
  return {
    email: email,
    domain: email ? email.split('@')[1] : '',
    versions: { code: CODE_VERSION, core: CORE.VERSION || null },
    token: ScriptApp.getOAuthToken() // PWA 가 Drive API 를 직접 부를 수 있는지 확인용 (허용된 주소로만 전달됨)
  };
}

/** 올리기·시트 기록 직전에 부름. 읽기 전용이면 폴더 하나 만들지 않고 여기서 멈춘다 */
function assertWritable_(cfg) {
  if (CORE.isReadOnly(cfg, CONFIG_DEFAULTS)) throw new Error('읽기 전용 상태입니다 — 올리기와 시트 기록이 막혀 있습니다.');
}

/**
 * 시트 탭의 값 (화면에 보이는 글자 그대로, 1행부터 · 최대 Z열) + 탭 번호(gid)
 * Sheets API(고급 서비스)로 읽는다. SpreadsheetApp 은 수식이 많은 회사 시트에서 5.8초~12분까지 걸렸다.
 * 고급 서비스가 꺼져 있을 때만 예전 방식.
 */
function readSheet_(cfg) { return readTabs_(cfg, [cfg.SHEET_TAB])[0]; }

/** 여러 탭을 한 번에. 첫 탭이 없으면 오류, 나머지는 없으면 null */
function readTabs_(cfg, names) {
  if (typeof Sheets === 'undefined') {
    var book = SpreadsheetApp.openById(cfg.SHEET_ID);
    return names.map(function (name, i) {
      var sheet = book.getSheetByName(name);
      if (!sheet && !i) throw new Error('시트 탭을 찾을 수 없습니다: ' + name);
      return sheet && { gid: sheet.getSheetId(), values: sheet.getDataRange().getDisplayValues() };
    });
  }
  var meta = Sheets.Spreadsheets.get(cfg.SHEET_ID, { fields: 'sheets.properties(sheetId,title,gridProperties.columnCount)' });
  var tabs = names.map(function (name, i) {
    var p = ((meta.sheets || []).filter(function (s) { return s.properties.title === name; })[0] || {}).properties;
    if (!p && !i) throw new Error('시트 탭을 찾을 수 없습니다: ' + name);
    var width = p && Math.min(p.gridProperties.columnCount, 26);
    return p ? { gid: p.sheetId || 0, width: width, range: "'" + name.replace(/'/g, "''") + "'!A:" + String.fromCharCode(64 + width) } : null;
  });
  var found = tabs.filter(Boolean);
  var res = Sheets.Spreadsheets.Values.batchGet(cfg.SHEET_ID, { ranges: found.map(function (t) { return t.range; }),
    valueRenderOption: 'FORMATTED_VALUE', majorDimension: 'ROWS' });
  return tabs.map(function (t) { return t && { gid: t.gid, values: CORE.padRows(res.valueRanges[found.indexOf(t)].values, t.width) }; });
}

/**
 * 누구의 요청을 볼지: 화면에서 고른 이름 → 로그인 계정 매칭표(스크립트 속성 DESIGNER_MAP, JSON) → 기본값(DESIGNER_NAME)
 * 팀장님처럼 시트에 배정이 없는 사람도 다른 디자이너를 골라 볼 수 있게 한다.
 */
function designerFor_(cfg, values, requested) {
  var map = {};
  try { map = JSON.parse(cfg.DESIGNER_MAP || '{}'); } catch (e) { map = {}; }
  Object.keys(map).forEach(function (k) { map[k.toLowerCase()] = map[k]; });
  return CORE.resolveDesigner(values, requested || '', Session.getActiveUser().getEmail(), map, cfg.DESIGNER_NAME);
}

/** 클라이언트: 고른 디자이너(없으면 내 계정 기준)의 미완료 요청 목록 */
function apiGetTasks(designer) {
  var t0 = Date.now();
  var cfg = getConfig();
  var reads = readTabs_(cfg, cfg.DOMESTIC_TAB ? [cfg.SHEET_TAB, cfg.DOMESTIC_TAB] : [cfg.SHEET_TAB]);
  var read = reads[0], values = read.values, domestic = reads[1] || null;
  var t1 = Date.now();
  // 보기만 하는 목록이라 국내 탭에만 있는 이름도 받는다 (올리기·기록은 designerFor_ 가 글로벌 탭 기준으로 다시 확인)
  var who = designer || designerFor_(cfg, values, '');
  var result = CORE.buildTaskList(values, who);

  // 2단계: 각 요청의 경로를 실제 드라이브와 대조 (같은 폴더는 한 번만 조회, 목록 화면은 5분 캐시)
  var listChildren = makeFolderLister({ cached: true });
  result.tasks.forEach(function (t) {
    t.resolved = CORE.resolvePath(t, cfg.ROOT_FOLDER_ID, listChildren);
  });
  addOthers_(result, cfg, values, domestic, who, listChildren);
  // 속도 측정 (화면의 버전 표시에 마우스를 올리면 보임)
  result.timing = { sheetMs: t1 - t0, rows: values.length, driveMs: listChildren.stats.ms, listCalls: listChildren.stats.calls,
    listCacheHits: listChildren.stats.cacheHits, totalMs: Date.now() - t0, driveApi: typeof Drive !== 'undefined', sheetsApi: typeof Sheets !== 'undefined' };
  result.versions = { code: CODE_VERSION, core: CORE.VERSION || null };
  result.designer = who;
  result.readOnly = CORE.isReadOnly(cfg, CONFIG_DEFAULTS); // 화면에서도 올리기를 막고 안내
  result.designers = CORE.listDesigners(values); // 디자이너 선택 목록
  if (domestic && !result.othersError) CORE.listDesigners(domestic.values).forEach(function (n) { if (result.designers.indexOf(n) < 0) result.designers.push(n); });
  result.sheetUrl = 'https://docs.google.com/spreadsheets/d/' + cfg.SHEET_ID + '/edit';
  result.sheetGid = read.gid; // 앱 안 시트 칸을 '글로벌입력' 탭으로 바로 열기
  result.loadedAt = Utilities.formatDate(new Date(), 'Asia/Seoul', 'HH:mm:ss');
  return result;
}

/** 그 밖의 업무(국내 전체 + 해외 홈페이지·썸네일 등)를 보기 전용으로 붙인다. 여기서 문제가 생겨도 올리기 목록은 그대로 보여 준다 */
var OTHERS_DAYS = 90;
function addOthers_(result, cfg, values, domestic, who, listChildren) {
  var since = Utilities.formatDate(new Date(Date.now() - OTHERS_DAYS * 86400000), 'Asia/Seoul', 'yyyy-MM-dd');
  var abroad = CORE.buildOtherList(values, who, false, since);
  result.others = abroad.items;
  result.othersOld = abroad.old;
  if (!cfg.DOMESTIC_TAB) return;
  try {
    if (!domestic) throw new Error('시트 탭을 찾을 수 없습니다: ' + cfg.DOMESTIC_TAB);
    var home = CORE.buildOtherList(domestic.values, who, true, since);
    result.domesticGid = domestic.gid;
    if (cfg.DOMESTIC_ROOT_ID) home.items.forEach(function (t) {
      t.resolved = CORE.resolveDomestic(t, cfg.DOMESTIC_ROOT_ID, listChildren, t.purpose === '카페' ? cafeStyle_(domestic.values, t.account) : '');
    });
    result.others = result.others.concat(home.items);
    result.othersOld += home.old;
  } catch (e) { result.othersError = e.message; }
}

/** 이 계정의 카페 업무를 지난번에 어디 두었나: 'date'(블로그/12/24) · 'branch:폴더이름'(카페게시판/광교) · ''(모름). 6시간 기억 */
function cafeStyle_(values, account) {
  var cache = CacheService.getUserCache(), key = 'cafe:' + String(account).trim().toLowerCase(), hit = cache.get(key);
  if (hit !== null) return hit;
  var style = '', id = CORE.lastCafeFolder(values, account);
  if (id) {
    try {
      var opt = { fields: 'name,parents', supportsAllDrives: true };
      var name = Drive.Files.get(Drive.Files.get(id, opt).parents[0], opt).name;
      style = /^\d+\/\d+$/.test(name.trim()) ? 'date' : 'branch:' + name.trim();
    } catch (e) { return ''; } // 지워졌거나 볼 수 없는 폴더 — 경로를 짐작하지 않음
  }
  cache.put(key, style, 21600);
  return style;
}

/** 클라이언트(완료 탭): 최근 days 일 안에 업로드일이 있는 내 완료 요청 */
function apiGetCompleted(days, designer) {
  var cfg = getConfig();
  days = Math.min(Math.max(parseInt(days, 10) || 30, 1), 3650);
  var values = readSheet_(cfg).values;
  var since = Utilities.formatDate(new Date(Date.now() - days * 86400000), 'Asia/Seoul', 'yyyy-MM-dd');
  var r = CORE.buildCompletedList(values, designer || designerFor_(cfg, values, ''), since);
  r.days = days;
  return r;
}

// ───────────────────────── 3단계: 업로드 ─────────────────────────

/** 시트를 새로 읽어 key 에 해당하는 요청을 찾는다 (화면을 띄운 뒤 시트가 바뀌었을 수 있으므로) */
function findTaskByKey_(key, designer) {
  var cfg = getConfig();
  var values = readSheet_(cfg).values;
  var list = CORE.buildTaskList(values, designerFor_(cfg, values, designer));
  var t = list.tasks.filter(function (x) { return x.key === key; })[0];
  if (!t) throw new Error('요청을 찾을 수 없습니다. 이미 완료됐거나 시트 내용이 바뀌었을 수 있습니다 — 새로고침 해 주세요.');
  return { task: t, cfg: cfg };
}

/** 폴더 안의 파일 [{id, name}] */
function listFiles_(folderId) {
  var out = [];
  var it = DriveApp.getFolderById(folderId).getFiles();
  while (it.hasNext()) {
    var f = it.next();
    if (!f.isTrashed()) out.push({ id: f.getId(), name: f.getName() });
  }
  return out;
}

/** 클라이언트: 업로드 패널을 열 때 대상 폴더의 기존 파일 (덮어쓰기 미리 표시용) */
function apiListFiles(folderId) {
  return folderId ? listFiles_(folderId) : [];
}

/**
 * 클라이언트: [업로드] 직전 호출.
 * 경로를 다시 확인하고 없는 폴더만 만든 뒤, 파일별 처리 계획과 업로드용 토큰을 돌려준다.
 * 잠금 안에서 재확인 → 생성하므로 두 번 눌러도 폴더가 중복되지 않는다.
 */
function apiPrepareUpload(key, files, designer) {
  assertWritable_(getConfig());
  var found = findTaskByKey_(key, designer);
  var t = found.task, cfg = found.cfg;

  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var res = CORE.resolvePath(t, cfg.ROOT_FOLDER_ID, makeFolderLister());
    if (res.status === 'ambiguous') {
      var amb = res.segments.filter(function (s) { return s.status === 'ambiguous'; })[0];
      throw new Error('중복 폴더가 있어 업로드할 수 없습니다: ' + amb.candidates.join(' / '));
    }

    var targetId = res.targetId;
    var created = [];
    if (res.status === 'create') {
      var parent = DriveApp.getFolderById(res.lastExistingId);
      CORE.foldersToCreate(res).forEach(function (name) {
        var parentId = parent.getId();
        parent = parent.createFolder(name);
        rememberCreatedFolder_(parentId, parent);
        created.push(name);
      });
      targetId = parent.getId();
    }

    return {
      targetId: targetId,
      folderUrl: 'https://drive.google.com/drive/folders/' + targetId,
      created: created,
      plans: CORE.planUploads(files || [], listFiles_(targetId)),
      token: ScriptApp.getOAuthToken()
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * 클라이언트(완료 탭 → 수정본 올리기): 완료된 요청 폴더에 수정본을 올리기 직전.
 * 같은 이름은 새 버전으로 교체(링크 그대로), 새 이름은 추가. 시트는 건드리지 않는다.
 * 완료된 요청의 N열 폴더가 아니면 거절 (아무 폴더에나 올리지 못하게).
 */
function apiPrepareRevision(folderId, files, designer) {
  var cfg = getConfig();
  assertWritable_(cfg);
  var values = readSheet_(cfg).values;
  if (!CORE.isCompletedFolder(values, designerFor_(cfg, values, designer), folderId)) {
    throw new Error('완료된 요청의 폴더가 아닙니다. 완료 탭을 새로고침한 뒤 다시 시도해 주세요.');
  }
  return {
    targetId: folderId,
    folderUrl: 'https://drive.google.com/drive/folders/' + folderId,
    created: [],
    plans: CORE.planUploads(files || [], listFiles_(folderId)),
    token: ScriptApp.getOAuthToken()
  };
}

// ───────────────────────── 4단계: 시트 완료 기입 ─────────────────────────

/**
 * 클라이언트: 업로드가 모두 끝난 뒤 [완료 처리].
 * 잠금 안에서 시트를 새로 읽어 행을 다시 찾고, N(폴더 URL)·Q(O)·R(분) 세 칸만 쓴다.
 */
function apiComplete(key, folderId, minutes, designer) {
  var cfg = getConfig();
  assertWritable_(cfg);
  var folderUrl = 'https://drive.google.com/drive/folders/' + DriveApp.getFolderById(folderId).getId();

  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var sheet = SpreadsheetApp.openById(cfg.SHEET_ID).getSheetByName(cfg.SHEET_TAB);
    var values = readSheet_(cfg).values;
    var plan = CORE.planCompletion(values, key, designerFor_(cfg, values, designer), folderUrl, minutes);
    plan.writes.forEach(function (w) { sheet.getRange(w.row, w.col).setValue(w.value); });
    SpreadsheetApp.flush();

    // 기입 직후 다시 읽어 검증 — 그 사이 누가 정렬했다면 행 번호가 어긋날 수 있다
    var after = readSheet_(cfg).values;
    var check = CORE.verifyCompletion(values, after, key, folderUrl);
    if (!check.ok) {
      throw new Error('기록 후 확인에 실패했습니다 (기입 중 시트 정렬·수정 가능성). ' +
        (check.wrongRows.length ? check.wrongRows.join(', ') + '행에 잘못 들어간 값이 있을 수 있습니다. ' : '') +
        '시트의 N·Q·R 열을 직접 확인해 주세요.');
    }
    return { row: check.row, writtenRow: plan.row, folderUrl: folderUrl, minutes: plan.writes[2].value };
  } finally {
    lock.releaseLock();
  }
}

/** parentId → 하위 폴더 [{id, name}] (요청 1회 안에서 캐시) */
/**
 * 폴더의 하위 폴더 목록 조회기 (한 번 부른 폴더는 이 실행 안에서 다시 조회하지 않음).
 *  opts.cached : true 면 사용자 캐시(5분)도 사용 — 목록 화면용. 올리기 직전(apiPrepareUpload)에는 쓰지 않음(항상 새로 조회)
 *  lister.stats : { calls, cacheHits, ms } 측정값 (apiGetTasks 응답의 timing 으로 화면에 표시)
 * 속도: Drive API(고급 서비스)로 "휴지통 아닌 하위 폴더의 id·name"을 한 번에 받는다.
 *       (예전 DriveApp 방식은 폴더마다 휴지통 여부·이름·ID를 따로 물어 요청 수십 건에서 느렸음)
 *       고급 서비스가 꺼져 있으면 예전 방식으로 동작.
 */
var LIST_TTL_SEC = 300;
function makeFolderLister(opts) {
  opts = opts || {};
  var memo = {}, stats = { calls: 0, cacheHits: 0, ms: 0 };
  var userCache = opts.cached ? CacheService.getUserCache() : null;
  function fetchKids(parentId) {
    if (typeof Drive !== 'undefined' && Drive.Files && Drive.Files.list) {
      var out = [], token = null;
      do {
        var res = Drive.Files.list({
          q: "'" + parentId + "' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false",
          fields: 'nextPageToken, files(id, name)', pageSize: 1000, pageToken: token || undefined,
          supportsAllDrives: true, includeItemsFromAllDrives: true, corpora: 'allDrives'
        });
        (res.files || []).forEach(function (f) { out.push({ id: f.id, name: f.name }); });
        token = res.nextPageToken;
      } while (token);
      return out;
    }
    var list = [], it = DriveApp.getFolderById(parentId).getFolders();
    while (it.hasNext()) { var f = it.next(); if (!f.isTrashed()) list.push({ id: f.getId(), name: f.getName() }); }
    return list;
  }
  var lister = function (parentId) {
    if (memo[parentId]) return memo[parentId];
    var t0 = Date.now(), out = null;
    if (userCache) {
      try { var hit = userCache.get('ls:' + parentId); if (hit) { out = JSON.parse(hit); stats.cacheHits++; } } catch (e) { out = null; }
    }
    if (!out) {
      out = fetchKids(parentId);
      stats.calls++;
      if (userCache) { try { userCache.put('ls:' + parentId, JSON.stringify(out), LIST_TTL_SEC); } catch (e) { /* 너무 크면 저장 생략 */ } }
    }
    out = out.slice();
    // 방금(10분 안) 이 앱이 만든 폴더인데 드라이브 목록에 아직 안 나온 것 보태기 — 여러 요청을 연달아 올릴 때 같은 폴더 중복 생성 방지
    recentlyCreated_(parentId).forEach(function (f) {
      if (out.some(function (o) { return o.id === f.id; })) return;
      try { if (!DriveApp.getFolderById(f.id).isTrashed()) out.push(f); } catch (e) { /* 지워졌으면 무시 */ }
    });
    memo[parentId] = out;
    stats.ms += Date.now() - t0;
    return out;
  };
  lister.stats = stats;
  return lister;
}

// 드라이브 목록은 방금 만든 폴더를 몇 초 늦게 보여줄 수 있다. 백그라운드 업로드로 같은 회차의 요청 여러 건이
// 연달아 준비되면, 앞 요청이 만든 "02.팝업2차"를 뒤 요청이 못 보고 하나 더 만들 수 있으므로 10분간 기억해 둔다.
var CREATED_TTL_SEC = 600;
function rememberCreatedFolder_(parentId, folder) {
  var c = CacheService.getScriptCache(), k = 'kids:' + parentId;
  var list = JSON.parse(c.get(k) || '[]');
  list.push({ id: folder.getId(), name: folder.getName() });
  c.put(k, JSON.stringify(list), CREATED_TTL_SEC);
  try { CacheService.getUserCache().remove('ls:' + parentId); } catch (e) { /* 무시 */ }
}
function recentlyCreated_(parentId) {
  try { return JSON.parse(CacheService.getScriptCache().get('kids:' + parentId) || '[]'); } catch (e) { return []; }
}

/** 에디터 디버그용: 목록 + 경로 판정을 로그로 출력 */
function debugTasks() {
  var r = apiGetTasks();
  Logger.log('헤더 행: ' + r.headerRow + ' / 대상 ' + r.tasks.length + '건 / 확인필요 ' + r.problems.length + '건');
  Logger.log('제외: ' + JSON.stringify(r.excluded));
  r.tasks.forEach(function (t) {
    var path = t.resolved.segments.map(function (s) {
      return s.status === 'exists' ? s.name : s.status === 'new' ? '+' + s.name : '?' + s.name;
    }).join(' / ');
    Logger.log([t.row, t.resolved.status, path].join(' | '));
  });
}
