/**
 * queue.js — 업로드 대기열
 * 뒤에서 올리기: 준비(폴더 확인·생성, 한 번에 하나) → 파일 전송(동시 4장) → 시트 완료 처리. 진행 패널.
 *
 * 화면 파일은 모듈 도구 없이 <script> 순서대로 읽힌다 (index.html). 함수는 파일끼리 공유되고, 함께 쓰는 상태는 state.js 의 S 에 있다.
 */
var jobSeq = 0;

/** 대기열에 작업 추가 (번호를 붙여 돌려줌). 대기열은 이 함수로만 늘린다 */
function addJob(job) { job.id = ++jobSeq; S.jobs.push(job); return job; }

var ACTIVE = { queued: 1, preparing: 1, uploading: 1, completing: 1 };

/**
 * 이 요청의 작업: 진행 중 · 실패해서 손봐야 함 · 방금(1분 안) 끝남.
 * 방금 끝난 것도 포함 — 시트 기록 직후 목록이 새로 그려지기 전에 같은 요청을 또 여는 일 방지
 */
function jobFor(key) {
  for (var i = S.jobs.length - 1; i >= 0; i--) {
    var j = S.jobs[i];
    if (j.key === key && (j.state !== 'done' || Date.now() - j.doneAt < 60000)) return j;
  }
  return null;
}

function activeJobs() { return S.jobs.filter(function (j) { return ACTIVE[j.state]; }); }

function unfinishedJobs() { return S.jobs.filter(function (j) { return j.state !== 'done'; }); }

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
    var known = S.knownFiles[prep.targetId] || {};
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
      markDoneStale();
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
  var list = S.jobs.filter(function (j) { return j.state !== 'done' || Date.now() - j.doneAt < 60000 || j.keep; });
  box.hidden = !list.length;
  if (!list.length) return;
  var act = activeJobs().length, fail = S.jobs.filter(function (j) { return j.state === 'failed'; }).length;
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
      x.addEventListener('click', function () { S.jobs.splice(S.jobs.indexOf(job), 1); renderQueue(); });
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
setInterval(function () { if (S.jobs.some(function (j) { return j.state === 'done'; })) renderQueue(); }, 15000);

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
