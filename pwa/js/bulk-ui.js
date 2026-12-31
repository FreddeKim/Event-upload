/**
 * bulk-ui.js — 폴더째 올리기 화면
 * 폴더를 읽어 요청과 짝지은 확인 표 → 건별 소요시간 → 대기열. 짝짓기 규칙은 ../bulk.js (테스트 있음).
 *
 * 화면 파일은 모듈 도구 없이 <script> 순서대로 읽힌다 (index.html). 함수는 파일끼리 공유되고, 함께 쓰는 상태는 state.js 의 S 에 있다.
 */
// 예전처럼 국가·지점 폴더를 통째로 놓으면 폴더 이름(지점/인쇄용·리사이징)으로 요청을 찾아 짝짓고,
// 확인 표에서 건별 소요시간만 넣으면 모두 대기열에 맡긴다. 짝짓기 규칙은 bulk.js (tests/bulk.test.js).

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

/** 목록 속 ZIP 을 풀어 폴더처럼 펼친 뒤 then(list). 지난 목록이면 풀기 전에 멈춘다 */
function withUnzipped(list, then) {
  if (!list.some(function (x) { return UNZIP.isZip(x.file.name); })) { then(list); return; }
  if (!ensureFresh()) return;
  toast('ZIP을 푸는 중입니다…');
  UNZIP.expand(list).then(function (all) { $('toast').hidden = true; then(all); },
    function (e) { toast('ZIP을 풀지 못했습니다: ' + e.message); });
}

function bulkTasks() {
  return ((S.current && S.current.tasks) || []).filter(function (t) { return !jobFor(t.key); });
}

/**
 * 확인 표 열기.
 *  row 없음 : 남은 요청 전체에서 짝짓기 (빈 곳에 놓기 · [폴더째 올리기] 버튼)
 *  row 있음 : 요청 줄 위에 지점 폴더를 놓은 경우 — 그 요청과 국가·지점·이벤트·차수가 같은 요청(= 인쇄용/리사이징 짝)
 *             안에서만 짝짓고, 이름에 없는 단서는 그 줄에서 채운다.
 *             폴더·파일 이름에 용도가 없으면(이미지만 있는 폴더) false → 호출한 쪽이 기존처럼 그 요청 서랍을 연다
 */
function openBulk(entries, row) {
  if (!S.current) { toast('요청 목록을 불러온 뒤에 다시 놓아 주세요.'); return true; }
  if (!ensureFresh()) return true; // 읽기 전용이어도 짝짓기 결과는 보여 준다 (맡기기는 updateBulkFoot·submitBulk 가 막음)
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
  if (!r.groups.length) { toast('놓은 폴더나 ZIP에 JPG·PNG 이미지가 없습니다.'); return true; }
  r.groups.forEach(function (g) { g.on = g.auto = !!g.key; g.minutes = ''; });
  r.title = title;
  S.bulk = r;
  $('bulkTitle').textContent = title;
  $('bulk').hidden = false;
  document.body.classList.add('bulk-open');
  renderBulk();
  var first = document.querySelector('#bulkList .b-row.on .b-min input');
  if (first) first.focus();
  return true;
}

function closeBulk() {
  S.bulk = null;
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
  if (BULK.conflicts(S.bulk.groups.filter(function (x) { return x.on; })).indexOf(g.id) >= 0) return '같은 요청을 두 폴더가 골랐습니다';
  return '';
}

function renderBulk() {
  if (!S.bulk) return;
  var groups = S.bulk.groups, ul = $('bulkList');
  var auto = groups.filter(function (g) { return g.auto; }).length;
  // 모든 폴더가 같은 바깥 폴더("중국작업/…") 안이면 줄마다 반복하지 않고 제목 아래 한 번만
  var root = groups[0].folder.split('/')[0];
  var shared = groups.length > 1 && groups.every(function (g) { return g.folder === root || g.folder.indexOf(root + '/') === 0; }) ? root + '/' : '';
  var unit = groups.some(function (g) { return g.split; }) ? '묶음 ' : '폴더 '; // 파일 이름으로 나뉘면 폴더 수가 아님
  $('bulkSub').textContent = (shared ? '「' + root + '」 안의 ' : '') + unit + groups.length + '개 중 ' + auto + '개를 요청과 자동으로 짝지었습니다' +
    (S.bulk.ignored ? ' · 이미지가 아닌 파일 ' + S.bulk.ignored + '개 제외' : '');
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
  var on = S.bulk.groups.filter(function (g) { return g.on; });
  var blocked = on.filter(function (g) { return bulkBlocker(g); });
  var noMin = on.filter(function (g) { return !(/^\d+$/.test(g.minutes) && +g.minutes >= 1); });
  return { on: on, blocked: blocked, noMin: noMin };
}

function updateBulkFoot() {
  if (!S.bulk) return;
  var s = bulkReady();
  var files = s.on.reduce(function (n, g) { return n + g.files.length; }, 0);
  var ro = !!(S.current && S.current.readOnly);
  $('bulkInfo').textContent = ro ? '읽기 전용 — 짝짓기 결과만 확인할 수 있습니다' : !s.on.length ? '올릴 폴더를 체크해 주세요'
    : s.blocked.length ? '확인이 필요한 줄 ' + s.blocked.length + '개 (빨간 줄)'
    : s.noMin.length ? '소요시간을 넣어 주세요 (' + s.noMin.length + '건 남음)'
    : '다 올라가면 건별로 시트에 자동 완료 처리됩니다';
  var go = $('bulkGo');
  go.disabled = ro || !s.on.length || !!s.blocked.length || !!s.noMin.length;
  go.textContent = s.on.length ? s.on.length + '건 · ' + files + '장 맡기기' : '맡기기';
  Array.prototype.forEach.call(document.querySelectorAll('#bulkList .b-row'), function (li) {
    var g = S.bulk.groups[+li.getAttribute('data-idx')];
    li.classList.toggle('need-min', g.on && !g.minutes);
  });
}

function submitBulk() {
  if (!S.bulk || $('bulkGo').disabled || !ensureWritable()) return;
  var s = bulkReady();
  s.on.forEach(function (g) {
    var t = taskByKey(g.key);
    addJob({
      mode: 'upload', task: t, key: t.key, designer: S.designer, minutes: g.minutes, targetId: null,
      items: g.files.map(function (f) { return { file: f, thumb: '', state: 'wait', progress: 0 }; }),
      state: 'queued', error: '', createdAt: Date.now()
    });
  });
  var added = S.jobs.slice(-s.on.length);
  closeBulk();
  openQueue();
  renderQueue();
  if (S.view === 'todo' && S.current) render(S.current);
  toast(added.length + '건을 맡겼습니다. 다 올라가면 시트에 자동으로 완료 처리됩니다.');
  added.forEach(runJob); // 준비(폴더 확인)는 serialPrep 으로 한 건씩, 파일 전송은 FILE_SLOTS 만큼 동시에
}
