/**
 * dragdrop.js — 끌어다 놓기
 * 창에 이미지·폴더를 끌어올 때 안내, 놓은 위치(요청 행/빈 곳/서랍)에 따라 나눠 보내기, 탐색기 우클릭 보내기(launchQueue).
 *
 * 화면 파일은 모듈 도구 없이 <script> 순서대로 읽힌다 (index.html). 함수는 파일끼리 공유되고, 함께 쓰는 상태는 state.js 의 S 에 있다.
 */
var dragDepth = 0;

function hasFiles(e) { return e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') >= 0; }

function rowAt(e) { return e.target.closest && e.target.closest('.req:not(.no-folder)'); } // 할 일 행 = 업로드, 완료 행 = 수정본 (폴더 링크 없는 완료 행 제외)

function clearTargets() { Array.prototype.forEach.call(document.querySelectorAll('.req.drop-target'), function (r) { r.classList.remove('drop-target'); }); }

function taskByKey(key) { return S.current && S.current.tasks.filter(function (t) { return t.key === key; })[0]; }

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
  var onDrawer = S.panel && e.target.closest && e.target.closest('#drawer');
  var mode = S.bulk ? 'none' : onDrawer ? 'none' : row ? 'row' : 'free';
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
      sub = [t ? taskLabel(t) : '', '폴더·ZIP|안에 인쇄용·리사이징이 함께 있으면 같은 지점·차수 요청에 나눠 담기'];
    }
  } else if (mode === 'free') {
    title = '여기에 놓으세요';
    sub = ['폴더·ZIP|폴더·파일 이름으로 요청을 찾아 한 번에 짝짓기 (인쇄용·리사이징 함께)',
      S.panel ? '이미지|지금 열린 요청에 추가' : '이미지|어느 요청에 올릴지 고르기'];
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
  if (entries.some(function (en) { return en.isDirectory || UNZIP.isZip(en.name); })) { // ZIP = 폴더와 똑같이
    var rowKey = row && row.getAttribute('data-key'), isDone = row && row.classList.contains('drow');
    readEntries(entries).then(function (raw) { withUnzipped(raw, function (list) {
      if (!rowKey) { if (S.view === 'done') showView('todo'); openBulk(list); return; }
      var imgs = list.map(function (x) { return x.file; }).filter(function (f) { return ALLOWED.test(f.name); });
      if (!imgs.length) { toast('놓은 폴더나 ZIP에 JPG·PNG 이미지가 없습니다.'); return; }
      if (isDone) { var x = doneByKey(rowKey); if (x) openRevision(x, imgs); return; }
      var t = taskByKey(rowKey);
      if (!t) return;
      // 폴더 안에 인쇄용·리사이징이 함께 있으면 같은 지점·차수의 두 요청으로 나눠 확인 표, 아니면 이 요청 서랍
      if (!jobFor(t.key) && openBulk(list, t)) return;
      cancelPick(); openPanel(t, imgs);
    }); });
    return;
  }
  if (S.bulk) return; // 확인 표가 열려 있는 동안 낱장은 받지 않음
  var files = Array.prototype.slice.call(e.dataTransfer.files);
  if (row) {                                   // ① 요청 행 위
    var t = taskByKey(row.getAttribute('data-key'));
    if (row.classList.contains('drow')) { var x = doneByKey(row.getAttribute('data-key')); if (x) openRevision(x, files); } // 완료 행 → 수정본
    else if (t) { cancelPick(); openPanel(t, files); }
  } else if (S.panel) {                          // ② 서랍이 열려 있으면 어디든
    addFiles(files);
  } else if (S.current) {                        // 빈 곳 → 요청 고르기 (완료 탭이었다면 할 일 탭으로)
    showView('todo');
    startPick(files);
  }
});

// ③ 탐색기 우클릭 → 연결 프로그램 → 팝업 업로드 (설치된 앱에서만)
if ('launchQueue' in window) {
  window.launchQueue.setConsumer(function (params) {
    if (!params.files || !params.files.length) return;
    Promise.all(params.files.map(function (h) { return h.getFile(); })).then(function (files) {
      if (S.panel) addFiles(files);
      else { showView('todo'); startPick(files); }
    });
  });
}
