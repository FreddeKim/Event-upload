/**
 * Code.gs — Apps Script 진입점 (웹앱 + 클라이언트 호출용 API)
 * 시트/드라이브 접근은 여기서만 하고, 해석 로직은 Core.gs 에 맡긴다.
 */
// 배포 버전 — Core.gs 의 VERSION, Index.html 의 CLIENT_VERSION 과 항상 같게
var CODE_VERSION = '2026.11.28-7';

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

/** 클라이언트: 내 미완료 팝업 요청 목록 */
function apiGetTasks() {
  var cfg = getConfig();
  var sheet = SpreadsheetApp.openById(cfg.SHEET_ID).getSheetByName(cfg.SHEET_TAB);
  if (!sheet) throw new Error('시트 탭을 찾을 수 없습니다: ' + cfg.SHEET_TAB);

  var values = sheet.getDataRange().getDisplayValues();
  var result = CORE.buildTaskList(values, cfg.DESIGNER_NAME);

  // 2단계: 각 요청의 경로를 실제 드라이브와 대조 (같은 폴더는 한 번만 조회)
  var listChildren = makeFolderLister();
  result.tasks.forEach(function (t) {
    t.resolved = CORE.resolvePath(t, cfg.ROOT_FOLDER_ID, listChildren);
  });
  result.versions = { code: CODE_VERSION, core: CORE.VERSION || null };
  result.designer = cfg.DESIGNER_NAME;
  result.sheetUrl = 'https://docs.google.com/spreadsheets/d/' + cfg.SHEET_ID + '/edit';
  result.loadedAt = Utilities.formatDate(new Date(), 'Asia/Seoul', 'HH:mm:ss');
  return result;
}

/** 클라이언트(완료 탭): 최근 days 일 안에 업로드일이 있는 내 완료 요청 */
function apiGetCompleted(days) {
  var cfg = getConfig();
  days = Math.min(Math.max(parseInt(days, 10) || 30, 1), 3650);
  var sheet = SpreadsheetApp.openById(cfg.SHEET_ID).getSheetByName(cfg.SHEET_TAB);
  if (!sheet) throw new Error('시트 탭을 찾을 수 없습니다: ' + cfg.SHEET_TAB);
  var since = Utilities.formatDate(new Date(Date.now() - days * 86400000), 'Asia/Seoul', 'yyyy-MM-dd');
  var r = CORE.buildCompletedList(sheet.getDataRange().getDisplayValues(), cfg.DESIGNER_NAME, since);
  r.days = days;
  return r;
}

// ───────────────────────── 3단계: 업로드 ─────────────────────────

/** 시트를 새로 읽어 key 에 해당하는 요청을 찾는다 (화면을 띄운 뒤 시트가 바뀌었을 수 있으므로) */
function findTaskByKey_(key) {
  var cfg = getConfig();
  var sheet = SpreadsheetApp.openById(cfg.SHEET_ID).getSheetByName(cfg.SHEET_TAB);
  var list = CORE.buildTaskList(sheet.getDataRange().getDisplayValues(), cfg.DESIGNER_NAME);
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
function apiPrepareUpload(key, files) {
  var found = findTaskByKey_(key);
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
        parent = parent.createFolder(name);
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

// ───────────────────────── 4단계: 시트 완료 기입 ─────────────────────────

/**
 * 클라이언트: 업로드가 모두 끝난 뒤 [완료 처리].
 * 잠금 안에서 시트를 새로 읽어 행을 다시 찾고, N(폴더 URL)·Q(O)·R(분) 세 칸만 쓴다.
 */
function apiComplete(key, folderId, minutes) {
  var cfg = getConfig();
  var folderUrl = 'https://drive.google.com/drive/folders/' + DriveApp.getFolderById(folderId).getId();

  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var sheet = SpreadsheetApp.openById(cfg.SHEET_ID).getSheetByName(cfg.SHEET_TAB);
    var values = sheet.getDataRange().getDisplayValues();
    var plan = CORE.planCompletion(values, key, cfg.DESIGNER_NAME, folderUrl, minutes);
    plan.writes.forEach(function (w) { sheet.getRange(w.row, w.col).setValue(w.value); });
    SpreadsheetApp.flush();

    // 기입 직후 다시 읽어 검증 — 그 사이 누가 정렬했다면 행 번호가 어긋날 수 있다
    var after = sheet.getDataRange().getDisplayValues();
    var check = CORE.verifyCompletion(values, after, key, folderUrl);
    if (!check.ok) {
      throw new Error('기록 후 확인에 실패했습니다 (기입 중 시트 정렬·수정 가능성). ' +
        (check.wrongRows.length ? check.wrongRows.join(', ') + '행에 잘못 들어간 값이 있을 수 있습니다. ' : '') +
        '시트의 N·Q·R 열을 직접 확인해 주세요.');
    }
    var result = { row: check.row, writtenRow: plan.row, folderUrl: folderUrl, minutes: plan.writes[2].value };
  } finally {
    lock.releaseLock();
  }
  // 시트 기록이 확정된 뒤, 잠금을 푼 다음 알림 (알림이 실패해도 완료 처리는 그대로 유효)
  result.notify = notifyCompletion_(cfg, plan, folderUrl);
  return result;
}

/**
 * 텔레그램 완료 알림 — 협업 시트의 기존 스크립트(condesign_tel.gs)와 같은 봇·채팅방·문구·기록 시트.
 * 기존 스크립트는 사람이 Q열을 바꿀 때만 동작하므로(스크립트 기록에는 onEdit 이 안 뜸) 앱이 대신 보낸다.
 * 토큰·채팅방이 스크립트 속성에 없으면 보내지 않는다 (테스트 환경에서 실제 팀 채팅방으로 가는 사고 방지).
 * 반환: { sent: true } | { sent: false, reason }
 */
function notifyCompletion_(cfg, plan, folderUrl) {
  if (!cfg.TELEGRAM_BOT_TOKEN || !cfg.TELEGRAM_CHAT_ID) return { sent: false, reason: '알림 설정 없음' };
  if (!CORE.shouldNotify(plan.keyword)) return { sent: false, reason: '알림 대상 키워드 아님' };
  var text = CORE.completionMessage(plan.branch, plan.keyword, folderUrl);
  try {
    var res = UrlFetchApp.fetch('https://api.telegram.org/bot' + cfg.TELEGRAM_BOT_TOKEN + '/sendMessage', {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify({ chat_id: cfg.TELEGRAM_CHAT_ID, text: text }),
      muteHttpExceptions: true
    });
    var body = {};
    try { body = JSON.parse(res.getContentText()); } catch (e) { /* 응답 해석 실패는 아래에서 처리 */ }
    if (res.getResponseCode() !== 200 || !body.ok) {
      return { sent: false, reason: '텔레그램 오류 ' + res.getResponseCode() + (body.description ? ': ' + body.description : '') };
    }
  } catch (err) {
    return { sent: false, reason: '전송 실패: ' + err.message };
  }
  // 기존 스크립트처럼 알림 기록 시트에도 [시각, 문구] 한 줄 (실패해도 알림은 이미 감)
  if (cfg.TELEGRAM_LOG_SHEET_ID) {
    try { SpreadsheetApp.openById(cfg.TELEGRAM_LOG_SHEET_ID).getSheets()[0].appendRow([new Date(), text]); }
    catch (e) { return { sent: true, logError: e.message }; }
  }
  return { sent: true };
}

/** parentId → 하위 폴더 [{id, name}] (요청 1회 안에서 캐시) */
function makeFolderLister() {
  var cache = {};
  return function (parentId) {
    if (cache[parentId]) return cache[parentId];
    var out = [];
    var it = DriveApp.getFolderById(parentId).getFolders();
    while (it.hasNext()) {
      var f = it.next();
      if (!f.isTrashed()) out.push({ id: f.getId(), name: f.getName() });
    }
    cache[parentId] = out;
    return out;
  };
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
