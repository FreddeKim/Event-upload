/**
 * main.js — 시작
 * 버튼·키보드 이벤트 연결, 서비스워커 등록, 연결 시작. 맨 마지막에 읽힌다.
 *
 * 화면 파일은 모듈 도구 없이 <script> 순서대로 읽힌다 (index.html). 함수는 파일끼리 공유되고, 함께 쓰는 상태는 state.js 의 S 에 있다.
 */
$('refresh').addEventListener('click', function () { if (S.view === 'done') loadDone(); else load(); });

$('tabTodo').addEventListener('click', function () { showView('todo'); });

$('tabDone').addEventListener('click', function () { showView('done'); });

$('settings').addEventListener('click', function () {
  toggleMenu(false);
  // 서버 연결을 바꾸면 올리는 중인 작업의 연결이 끊기므로, 대기열이 끝난 뒤에만
  if (activeJobs().length) { toast('올리는 중인 작업이 끝난 뒤에 서버 연결 설정을 바꿀 수 있습니다.'); openQueue(); return; }
  closePanel(); clearTasks(); showSetup();
});

$('acct').addEventListener('click', function (e) { e.stopPropagation(); toggleMenu(); });

$('acctMenu').addEventListener('click', function (e) { e.stopPropagation(); });

document.addEventListener('click', function () { toggleMenu(false); });

$('menuCheck').addEventListener('click', function () { toggleMenu(false); S.bridge ? checkAccount() : connect(); });

$('menuGoogle').addEventListener('click', function () { toggleMenu(false); });

// 다른 창(구글 계정 전환 등)에서 돌아오면 5분 넘게 지났을 때만 다시 확인
window.addEventListener('focus', function () {
  if (S.bridge && (!S.account.checkedAt || Date.now() - S.account.checkedAt > RECHECK_MS)) checkAccount();
});

$('dlgClose').addEventListener('click', closePanel);

$('dlgCancel').addEventListener('click', closePanel);

$('dlgUpload').addEventListener('click', submitPanel);

$('minutes').addEventListener('input', function () { if (S.panel) renderPanel(); });

$('minutes').addEventListener('keydown', function (e) { if (e.key === 'Enter') submitPanel(); }); // 소요시간 넣고 Enter = 올리기

$('qHead').addEventListener('click', function () {
  var q = $('queue'), collapsed = q.classList.toggle('collapsed');
  $('qHead').setAttribute('aria-expanded', String(!collapsed));
});

document.addEventListener('keydown', function (e) {
  if (e.key !== 'Escape') return;
  if (!$('acctMenu').hidden) toggleMenu(false);
  else if (S.bulk) closeBulk();
  else if (S.picked) cancelPick(); else closePanel();
});

$('fileInput').addEventListener('change', function () { addFiles(this.files); this.value = ''; });

// [폴더째 올리기] 버튼 → 폴더 선택 창 (폴더 하나를 고르면 그 안의 지점 폴더들을 모두)
$('dirInput').addEventListener('change', function () {
  var list = Array.prototype.map.call(this.files, function (f) { return { file: f, path: f.webkitRelativePath || f.name }; });
  this.value = '';
  if (list.length) withUnzipped(list, function (all) { openBulk(all); });
});

$('bulkClose').addEventListener('click', closeBulk);

$('bulkCancel').addEventListener('click', closeBulk);

$('bulkGo').addEventListener('click', submitBulk);

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');

$('ver').textContent = 'v' + CLIENT_VERSION;

connect();

// 올리는 중이거나 손봐야 하는(실패) 작업이 있으면 앱 창을 닫기 전에 브라우저가 한 번 확인 — 창을 닫으면 업로드가 멈춤
window.addEventListener('beforeunload', function (e) {
  if (unfinishedJobs().length) { e.preventDefault(); e.returnValue = ''; }
});
