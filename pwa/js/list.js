/**
 * list.js — 할 일 목록 화면
 * 요약 줄·목록 행·상태 배지·폴더 경로·D-day·탭 전환(showView)·디자이너 선택.
 *
 * 화면 파일은 모듈 도구 없이 <script> 순서대로 읽힌다 (index.html). 함수는 파일끼리 공유되고, 함께 쓰는 상태는 state.js 의 S 에 있다.
 */
/**
 * 디자이너 선택: 시트 P열에 있는 이름 중에서. 바꾸면 할 일·완료 목록이 그 사람 기준으로 바뀐다.
 * (업로드·완료 처리도 고른 디자이너의 요청에 대해서만 — 서버가 시트에 있는 이름인지 다시 확인)
 */
function designerPicker(r) {
  var names = (r.designers || []).slice();
  if (names.indexOf(r.designer) < 0) names.unshift(r.designer);
  var sel = el('select', { cls: 'designer-sel', 'aria-label': '디자이너 선택', title: '누구의 요청을 볼지 고르기' });
  names.forEach(function (n) {
    var o = el('option', { value: n, text: n + ' 디자이너' });
    if (n === r.designer) o.selected = true;
    sel.appendChild(o);
  });
  sel.addEventListener('change', function () {
    // 완료 처리 전인 서랍이 있으면 디자이너를 바꾸지 않음 (한 번 막고 안내)
    if (!closePanel()) { sel.value = r.designer; return; }
    setDesigner(sel.value);
    clearTasks();
    $('doneCount').textContent = '';
    load();
  });
  return sel;
}

function render(r) {
  renderVersion(r.versions);
  $('who').textContent = r.designer + ' 디자이너';
  var all = allWork(r), others = r.others || [];
  $('todoCount').textContent = all.length;
  if (S.view !== 'todo') return; // 완료 탭을 보고 있으면 목록은 그리지 않음 (탭으로 돌아올 때 그림)

  var shown = visibleTasks(all);

  // 요약 + 필터
  var h1 = el('h1');
  h1.appendChild(document.createTextNode(all.length ? '남은 업무 ' : '남은 업무가 없습니다'));
  if (all.length) { h1.appendChild(el('b', { text: String(all.length) })); h1.appendChild(document.createTextNode('건')); }
  var bulkBtn = r.tasks.length ? el('button', { cls: 'bulk-btn', type: 'button', title: '지점 폴더 여러 개를 한 번에 — 폴더 이름으로 요청을 찾아 짝짓습니다 (폴더나 ZIP을 목록에 끌어다 놓아도 됩니다)', text: '폴더째 올리기' }) : null;
  if (bulkBtn) bulkBtn.addEventListener('click', function () { if (ensureFresh()) $('dirInput').click(); });
  var head = el('div', { cls: 'lead' }, [h1, designerPicker(r), sheetButton(r.sheetUrl), bulkBtn,
    r.stale
      ? el('span', { cls: 'stale' + (r.loadError ? ' err' : ''), text: r.loadError
          ? '지난 목록(' + staleTime(r.staleAt) + ' 기준)입니다 · 새로 불러오지 못했습니다: ' + r.loadError
          : '지난 목록(' + staleTime(r.staleAt) + ' 기준) · ' + (r.slow ? '시트 응답이 늦습니다. 도착하면 바꿉니다' : '최신 목록 불러오는 중…') })
      : el('span', { cls: 'meta', text: '이미지 올리기 ' + r.tasks.length + '건' + (others.length ? ', 그 밖의 업무 ' + others.length + '건' : '') +
          (r.othersOld ? ', 90일 지난 ' + r.othersOld + '건은 숨김' : '') + ' (' + r.loadedAt + ' 기준)' })]);
  document.body.classList.toggle('is-stale', !!r.stale);
  var lead = $('lead');
  lead.innerHTML = '';
  lead.appendChild(head);
  if (r.readOnly) lead.appendChild(el('div', { cls: 'notice-bar warn', id: 'readOnlyBar' }, [
    el('span', { text: '읽기 전용 — 목록과 폴더 경로만 확인할 수 있습니다. 올리기와 시트 기록은 막혀 있습니다.' })]));
  if (r.othersError) lead.appendChild(el('div', { cls: 'notice-bar warn', text: '국내 업무를 불러오지 못했습니다: ' + r.othersError }));
  var fbox = filterCard(all, shown.length);
  if (fbox) lead.appendChild(fbox);

  // 목록
  var list = $('list');
  list.innerHTML = '';
  if (!all.length) {
    list.appendChild(el('div', { cls: 'state', text: '이번 주 요청을 모두 끝냈습니다. 새 요청이 들어오면 새로고침해 주세요.' }));
  } else if (!shown.length) {
    list.appendChild(el('div', { cls: 'state', text: '필터에 맞는 요청이 없습니다. 위의 칩을 다시 눌러 필터를 풀어 주세요.' }));
  } else {
    var ul = el('ul', { cls: 'reqs' });
    shown.forEach(function (t) { ul.appendChild(isOther(t) ? otherRowEl(t) : rowEl(t)); });
    list.appendChild(ul);
  }
  var st = { create: 0, ambiguous: 0 };
  shown.forEach(function (t) { if (!isOther(t) && st[t.resolved.status] !== undefined) st[t.resolved.status]++; });
  if (st.create || st.ambiguous) {
    list.appendChild(el('p', { cls: 'list-note', text:
      (st.create ? st.create + '건은 업로드할 때 폴더를 새로 만듭니다.' : '') +
      (st.ambiguous ? ' ' + st.ambiguous + '건은 중복 폴더 때문에 업로드할 수 없습니다.' : '') }));
  }
  markActive();

  var pl = $('problemList');
  pl.innerHTML = '';
  $('problems').hidden = !r.problems.length;
  r.problems.forEach(function (t) {
    pl.appendChild(el('div', { cls: 'problem', text: t.row + '행 ' + (t.account || '-') + ' / ' + (t.branch || '-') + ' / ' + (t.keyword || '-') + ': ' + t.issues.join(', ') }));
  });
}

/** 올리기 요청 + 그 밖의 업무를 업로드일 순으로 */
function allWork(r) {
  var day = function (t) { var m = /(\d{4})\D+(\d{1,2})\D+(\d{1,2})/.exec(t.uploadDate || ''); return m ? m[1] * 10000 + m[2] * 100 + +m[3] : 99999999; };
  return r.tasks.concat(r.others || []).sort(function (a, b) { return day(a) - day(b); });
}

/** 그 밖의 업무 = 앱에서 올리지 않고 보기만 하는 것 (국내 전체, 해외 홈페이지·썸네일 등) */
function isOther(t) { return t.domestic !== undefined; }

function planLink(t) {
  return t.planUrl ? el('a', { cls: 'plan-link', href: t.planUrl, target: '_blank', rel: 'noopener', text: '기획안', title: '상세 기획안 열기' }) : null;
}

function otherRowEl(t) {
  var res = t.resolved;
  var badge = !res ? el('span', { cls: 'status st-create', text: '폴더 규칙 없음' })
    : res.status === 'ready' ? el('span', { cls: 'status st-ready', text: '폴더 있음' })
    : res.status === 'create' ? el('span', { cls: 'status st-create', text: '폴더 아직 없음' })
    : el('span', { cls: 'status st-ambiguous', text: '중복 폴더' });
  return el('li', { cls: 'req no-folder other', 'data-key': t.key, style: '--shade:' + (SHADE[t.country] || 'var(--muted)'), title: '보기 전용 — 이 업무는 앱에서 올리지 않습니다' }, [
    el('div', null, [el('span', { cls: 'date', text: shortDate(t.uploadDate) }), dueLabel(t.uploadDate)]),
    el('div', { style: 'min-width:0' }, [
      el('div', { cls: 'title' }, [
        countryBadge(t.country),
        el('span', { cls: 'branch', text: t.branchFolder || t.branch || t.brand }),
        el('span', { cls: 'purpose', text: t.purpose }), planLink(t)
      ]),
      el('div', { cls: 'kw', text: t.keyword + (t.domestic && t.account ? ' · ' + t.account : ''), title: t.keyword + (t.note ? '\n요청사항: ' + t.note : '') })
    ]),
    el('div', { cls: 'where' }, [rowSheetBtn(t.row, t.domestic ? S.current.domesticGid : null), badge, res ? pathCell(res, 'div', true) : null])
  ]);
}

function rowEl(t) {
  var job = jobFor(t.key);
  // 올리는 중(또는 실패해 손봐야 하는) 요청: 상태·경로 대신 진행 상황, 다시 열거나 놓을 수 없음
  var where = job
    ? el('div', { cls: 'where' }, [el('span', { cls: 'status st-job' + (job.state === 'failed' ? ' st-fail' : ''), 'data-jobkey': t.key, text: jobRowText(job) })])
    : el('div', { cls: 'where' }, [rowSheetBtn(t.row), statusBadge(t.resolved), pathCell(t.resolved, 'div', true)]);
  var li = el('li', { cls: 'req' + (job ? ' in-queue' : ''), 'data-key': t.key, tabindex: '0', style: '--shade:' + SHADE[t.country], title: job ? '올리는 중 — 아래 진행 상황에서 확인' : t.uploadDate + ' 업로드' }, [
    el('div', null, [el('span', { cls: 'date', text: shortDate(t.uploadDate) }), dueLabel(t.uploadDate)]),
    el('div', { style: 'min-width:0' }, [
      el('div', { cls: 'title' }, [
        countryBadge(t.country),
        el('span', { cls: 'branch', text: t.branchFolder || t.branch }),
        el('span', { cls: 'purpose' + (t.purpose === '인쇄용' ? ' print' : ''), text: t.purpose }),
        el('span', { cls: 'event ev-' + t.eventKey, text: t.eventLabel.replace(/^\d+월 /, '') }), // "팝업 1차", "첫방문"
        planLink(t)
      ]),
      el('div', { cls: 'kw', text: t.keyword })
    ]),
    where
  ]);
  li.addEventListener('click', function (e) {
    if (e.target.closest('a, button')) return;
    openPanel(t, takePicked());
  });
  li.addEventListener('keydown', function (e) { if (e.key === 'Enter' && e.target === li) openPanel(t, takePicked()); });
  return li;
}

function showView(v) {
  if (S.view === v) return;
  S.view = v;
  $('tabTodo').setAttribute('aria-selected', String(v === 'todo'));
  $('tabDone').setAttribute('aria-selected', String(v === 'done'));
  cancelPick();
  if (v === 'done') {
    if (S.doneStale || !S.doneData) { $('lead').innerHTML = ''; setState('완료 내역을 불러오는 중…'); loadDone(); }
    else renderDone(S.doneData);
  } else if (S.current) {
    render(S.current);
  }
}

function statusBadge(res) {
  if (res.status === 'ready') return el('span', { cls: 'status st-ready', text: '업로드 가능' });
  if (res.status === 'create') {
    var n = res.segments.filter(function (s) { return s.status === 'new'; }).length;
    return el('span', { cls: 'status st-create', text: '폴더 ' + n + '개 만들기' });
  }
  return el('span', { cls: 'status st-ambiguous', text: '중복 폴더' });
}

/**
 * 경로: 기존=흐림, 신규=초록 +이름, 중복=빨강. 끝에 가장 깊은 기존 폴더 열기.
 * compact: 목록에서는 회차 / 지점 / 용도만 (연월·국가·02.팝업이벤트는 행에 이미 드러남), 전체 경로는 마우스를 올리면
 */
function pathCell(res, tag, compact) {
  var box = el(tag || 'div', { cls: 'path' });
  var deepest = null;
  // 이벤트 칸까지 줄임 (회사 드라이브는 앞에 연도 칸이 하나 더 있어 개수가 아니라 칸 이름으로 찾음)
  var levels = res.segments.map(function (s) { return s.level; });
  var from = levels.indexOf('이벤트') >= 0 ? levels.indexOf('이벤트') + 1 : levels.indexOf('구분'); // 국내 업무는 연도·월을 줄임
  var full = res.segments.map(function (s) { return (s.status === 'new' ? '+' : '') + s.name; }).join(' / ');
  if (compact) box.title = full;
  res.segments.forEach(function (s, i) {
    if (s.status === 'exists') deepest = s.id;
    if (compact && i < from) return;
    if (compact && i === from) box.appendChild(el('span', { cls: 'sep', text: '… /' }));
    else if (i) box.appendChild(el('span', { cls: 'sep', text: '/' }));
    if (s.status === 'exists') box.appendChild(el('span', { cls: 'seg', text: s.name }));
    else if (s.status === 'new') box.appendChild(el('span', { cls: 'seg seg-new', text: '+' + s.name }));
    else if (s.status === 'ambiguous') box.appendChild(el('span', { cls: 'seg seg-ambiguous', text: s.name, title: '후보 폴더가 여러 개: ' + s.candidates.join(' / ') }));
    else box.appendChild(el('span', { cls: 'seg', text: s.name }));
  });
  if (deepest) {
    var a = el('a', { href: 'https://drive.google.com/drive/folders/' + deepest, target: '_blank', rel: 'noopener', text: '열기',
      title: res.status === 'ready' ? '업로드될 폴더 열기' : '마지막으로 있는 폴더 열기' });
    box.appendChild(a);
  }
  return box;
}

function markActive() {
  Array.prototype.forEach.call(document.querySelectorAll('.req'), function (li) {
    li.classList.toggle('active', !!S.panel && li.getAttribute('data-key') === S.panel.task.key);
  });
}
