/**
 * drawer.js — 업로드 서랍
 * 요청 하나에 올릴 이미지와 소요시간을 정하는 오른쪽 서랍 + 어느 요청에 올릴지 고르기(우클릭 보내기).
 * [올리기]를 누르면 대기열(queue.js)에 넘긴다.
 *
 * 화면 파일은 모듈 도구 없이 <script> 순서대로 읽힌다 (index.html). 함수는 파일끼리 공유되고, 함께 쓰는 상태는 state.js 의 S 에 있다.
 */

function startPick(files) {
  if (!ensureWritable()) return;
  S.picked = Array.prototype.slice.call(files);
  var bar = $('pickBar');
  bar.innerHTML = '';
  var cancel = el('button', { cls: 'btn', type: 'button', text: '취소' });
  cancel.addEventListener('click', cancelPick);
  bar.appendChild(el('div', { cls: 'notice-bar pick' }, [
    el('span', { text: '이미지 ' + S.picked.length + '장을 어느 요청에 올릴까요? 아래 목록에서 요청을 선택해 주세요.' }), cancel]));
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function cancelPick() { S.picked = null; $('pickBar').innerHTML = ''; }

function takePicked() { var f = S.picked; cancelPick(); return f; }

// 서랍에서 이미지·소요시간을 정하고 [올리기]를 누르면 서랍은 바로 닫히고, 실제 업로드와 시트 완료 처리는
// 아래 "업로드 대기열"이 뒤에서 한다 → 올라가는 동안 다른 요청을 계속 작업할 수 있다.

// 이번 실행 중 올렸거나 확인한 파일: 폴더 ID → { 파일명: 파일 ID }
// 드라이브 목록은 방금 올린 파일을 몇 초 늦게 보여줄 수 있어서, 서버만 믿으면 같은 이름을 "새 파일"로 또 만든다(중복).
// 여기 기록된 파일은 무조건 "새 버전으로 덮어쓰기"로 처리한다.

function remember(folderId, name, id) {
  if (folderId && name && id) (S.knownFiles[folderId] = S.knownFiles[folderId] || {})[name] = id;
}

/**
 * 수정본 올리기 (완료 탭): 완료된 요청의 폴더에 같은 이름으로 올려 새 버전으로 교체. 시트는 건드리지 않는다.
 * 수정 요청은 메신저로 오고, 원본과 같은 파일명으로 작업한다는 실제 방식에 맞춤.
 */
function openRevision(x, files) {
  var folderId = folderIdOf(x);
  if (!folderId || !ensureWritable()) return;
  if (S.panel && S.panel.mode === 'revise' && S.panel.targetId === folderId) { if (files && files.length) addFiles(files); return; }
  S.panel = { mode: 'revise', task: x, key: 'rev:' + folderId, items: [], existing: Object.assign({}, S.knownFiles[folderId] || {}), targetId: folderId };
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
  var mine = S.panel;
  call('apiListFiles', folderId).then(function (fs) {
    if (S.panel !== mine) return;
    fs.forEach(function (f) { remember(folderId, f.name, f.id); S.panel.existing[f.name] = f.id; });
    renderExisting(fs);
    relabel();
  }).catch(function (e) { grid.innerHTML = ''; grid.appendChild(el('span', { cls: 'hint', text: '폴더 파일을 불러오지 못했습니다: ' + e.message })); });
  showDrawer();
  if (files && files.length) addFiles(files); else renderPanel();
}

/** 수정본 서랍: 폴더에 지금 있는 파일 (썸네일 + 이름). 교체될 파일은 표시 */
function renderExisting(fs) {
  var grid = $('existingGrid');
  if (!grid || !S.panel) return;
  grid.innerHTML = '';
  if (!fs.length) { grid.appendChild(el('span', { cls: 'hint', text: '폴더가 비어 있습니다.' })); return; }
  var replacing = {};
  S.panel.items.forEach(function (it) { if (it.action === 'overwrite') replacing[it.file.name] = true; });
  fs.sort(function (a, b) { return a.name.localeCompare(b.name, 'ko', { numeric: true }); }).forEach(function (f) {
    var img = el('img', { src: 'https://drive.google.com/thumbnail?id=' + encodeURIComponent(f.id) + '&sz=w160', alt: '', loading: 'lazy' });
    img.addEventListener('error', function () { img.replaceWith(el('span', { cls: 'noimg', text: 'IMG' })); });
    grid.appendChild(el('figure', { cls: replacing[f.name] ? 'replacing' : '', title: f.name }, [img, el('figcaption', { text: f.name })]));
  });
  S.panel.existingList = fs;
}

function openPanel(t, files) {
  if (!ensureFresh() || !ensureWritable()) return;
  // 이미 올리는 중인 요청이면 서랍을 다시 열지 않음 (같은 요청을 두 번 완료 처리하는 일 방지)
  var running = jobFor(t.key);
  if (running) {
    toast(taskLabel(t) + (running.state === 'done' ? ' 요청은 방금 완료 처리했습니다.' : ' 요청은 이미 올리는 중입니다. 왼쪽 아래 진행 상황에서 확인해 주세요.'));
    openQueue(); return;
  }
  // 같은 요청이 열려 있으면 새로 열지 않고 파일만 추가
  if (S.panel && S.panel.mode === 'upload' && S.panel.task.key === t.key) { if (files && files.length) addFiles(files); return; }
  var known = (t.resolved && t.resolved.targetId && S.knownFiles[t.resolved.targetId]) || {};
  S.panel = { mode: 'upload', task: t, key: t.key, items: [], existing: Object.assign({}, known), targetId: null };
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
    var mine = S.panel;
    call('apiListFiles', t.resolved.targetId).then(function (fs) {
      if (S.panel !== mine) return;
      fs.forEach(function (f) {
        remember(t.resolved.targetId, f.name, f.id);
        if (!S.panel.existing[f.name]) S.panel.existing[f.name] = f.id;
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
  if (!S.panel) return true;
  S.panel.items.forEach(function (it) { if (it.thumb && !it.queued) { try { URL.revokeObjectURL(it.thumb); } catch (e) { /* 무시 */ } } });
  S.panel = null;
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
  if (!S.panel) return;
  var seen = {};
  S.panel.items.forEach(function (it) {
    var name = it.file.name;
    if (!ALLOWED.test(name)) { it.action = 'reject'; it.reason = 'JPG·PNG만 올릴 수 있습니다'; }
    else if (seen[name]) { it.action = 'reject'; it.reason = '같은 이름의 파일이 이미 있습니다'; }
    else if (S.panel.existing[name]) { it.action = 'overwrite'; it.reason = ''; }
    else { it.action = 'create'; it.reason = ''; }
    seen[name] = true;
  });
  renderPanel();
}

/** 같은 자리에 후보 폴더가 여러 개라 업로드를 막아야 하는지 (수정본 모드는 폴더가 정해져 있어 해당 없음) */
function isAmbiguous() { return !!(S.panel && S.panel.task.resolved && S.panel.task.resolved.status === 'ambiguous'); }

function addFiles(fileList) {
  if (!S.panel || isAmbiguous()) return;
  Array.prototype.forEach.call(fileList, function (f) { S.panel.items.push({ file: f }); });
  S.panel.items.sort(function (a, b) { return a.file.name.localeCompare(b.file.name, 'ko', { numeric: true }); });
  relabel();
}

function minutesValue() {
  var m = $('minutes').value.trim();
  return /^\d+$/.test(m) && +m >= 1 ? m : '';
}

function renderPanel() {
  if (!S.panel) return;
  var ul = $('files');
  ul.innerHTML = '';
  var revise = S.panel.mode === 'revise';
  S.panel.items.forEach(function (it, idx) {
    var tagText = (revise ? { create: '추가', overwrite: '교체', reject: '제외' } : { create: '새 파일', overwrite: '새 버전', reject: '제외' })[it.action] || '';
    var stateEl = el('div', { cls: 'fstate', text: it.action === 'reject' ? it.reason : '', title: it.reason || '' });
    var rm = el('button', { cls: 'rm', type: 'button', title: '목록에서 빼기', 'aria-label': it.file.name + ' 빼기', text: '×' });
    rm.addEventListener('click', function () { S.panel.items.splice(idx, 1); relabel(); });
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

  var todo = S.panel.items.filter(function (it) { return it.action !== 'reject'; });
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
    : S.panel.task.purpose + ' 폴더에 ' + todo.length + '개 올리기';
  if (revise && S.panel.existingList) renderExisting(S.panel.existingList); // 교체될 원본 표시 갱신
  $('drop').classList.toggle('disabled', amb);
}

/** [올리기]: 대기열에 넘기고 서랍은 바로 닫는다 */
function submitPanel() {
  var p = S.panel;
  if (!p || $('dlgUpload').disabled) return;
  var items = p.items.filter(function (it) { return it.action !== 'reject'; });
  if (!items.length) return;
  if (p.mode === 'upload' && !minutesValue()) { $('minutes').focus(); return; }
  if (p.mode === 'upload' && jobFor(p.key)) { toast('이 요청은 이미 올리는 중이거나 방금 완료 처리했습니다.'); return; }
  items.forEach(function (it) { it.queued = true; });
  var job = {
    mode: p.mode, task: p.task, key: p.key, designer: S.designer,
    minutes: p.mode === 'upload' ? minutesValue() : '',
    targetId: p.mode === 'revise' ? p.targetId : null,
    items: items.map(function (it) { return { file: it.file, thumb: it.thumb, state: 'wait', progress: 0 }; }),
    state: 'queued', error: '', createdAt: Date.now()
  };
  addJob(job);
  closePanel();
  openQueue();
  renderQueue();
  if (S.view === 'todo' && S.current) render(S.current); // 행에 "올리는 중" 표시
  runJob(job);
}
