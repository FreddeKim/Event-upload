/**
 * done.js — 완료 탭
 * 최근 완료 요청 불러오기·검색·행. 행을 누르거나 이미지를 놓으면 수정본 올리기(drawer.js).
 *
 * 화면 파일은 모듈 도구 없이 <script> 순서대로 읽힌다 (index.html). 함수는 파일끼리 공유되고, 함께 쓰는 상태는 state.js 의 S 에 있다.
 */
// 최근 doneDays 일(업로드일 기준) 안에 내가 완료한 요청. 처음 탭을 열 때·완료 처리 뒤에만 불러온다.
var DONE_STEP = 30;

var doneDays = DONE_STEP;

function loadDone() {
  $('refresh').disabled = true;
  return call('apiGetCompleted', doneDays, S.designer)
    .then(function (d) {
      $('refresh').disabled = false;
      S.doneData = d; S.doneStale = false;
      $('doneCount').textContent = d.items.length;
      if (S.view === 'done') renderDone(d);
    })
    .catch(function (e) {
      $('refresh').disabled = false;
      if (S.view === 'done') setState('완료 내역을 불러오지 못했습니다: ' + e.message, true);
    });
}

// 완료 탭 검색 — 메신저로 "잠실 인쇄용 수정해 주세요"가 오면 바로 찾게 (지점·키워드·국가·용도·이벤트)
var doneQuery = '';

function matchQuery(x) {
  // 띄어 쓴 단어마다 따로 찾고 모두 들어 있어야 (예: "잠실 인쇄" → 잠실 AND 인쇄)
  var terms = doneQuery.trim().toLowerCase().split(/\s+/).filter(String);
  if (!terms.length) return true;
  var hay = [x.branch, x.branchFolder, x.keyword, x.country, x.purpose, x.eventName].join(' ').replace(/\s+/g, '').toLowerCase();
  return terms.every(function (t) { return hay.indexOf(t) >= 0; });
}

function renderDone(d) {
  var shown = visibleTasks(d.items);
  var mins = shown.reduce(function (s, x) { return s + (x.minutes || 0); }, 0);
  var h1 = el('h1');
  h1.appendChild(document.createTextNode('최근 ' + d.days + '일 완료 '));
  h1.appendChild(el('b', { text: String(d.items.length) }));
  h1.appendChild(document.createTextNode('건'));
  var lead = $('lead');
  lead.innerHTML = '';
  lead.appendChild(el('div', { cls: 'lead' }, [h1, S.current ? sheetButton(S.current.sheetUrl) : null,
    el('span', { cls: 'meta', text: (S.current ? S.current.designer + ' 디자이너 · ' : '') + '업로드일 ' + (d.since || '') + ' 이후 · 소요시간 합계 ' + fmtMinutes(mins) + (filterCount() ? ' (필터 기준)' : '') })]));
  var fbox = filterCard(d.items, shown.length);
  if (fbox) lead.appendChild(fbox);

  // 검색창은 다시 그리지 않고 목록만 갱신 (입력 중 커서가 사라지지 않게)
  var search = el('input', { type: 'search', cls: 'done-search', placeholder: '지점·키워드로 찾기 (예: 잠실 인쇄)', 'aria-label': '완료 요청 검색' });
  search.value = doneQuery;
  search.addEventListener('input', function () { doneQuery = search.value; renderDoneList(d); });
  lead.appendChild(el('div', { cls: 'done-tools' }, [search,
    el('span', { cls: 'hint', text: '수정 작업 시 수정이미지를 끌어다 놓으세요.' })]));
  renderDoneList(d);
  $('problems').hidden = true;
}

function renderDoneList(d) {
  var shown = visibleTasks(d.items).filter(matchQuery);
  var list = $('list');
  list.innerHTML = '';
  if (!d.items.length) {
    list.appendChild(el('div', { cls: 'state', text: '최근 ' + d.days + '일 동안 완료한 요청이 없습니다.' }));
  } else if (!shown.length) {
    list.appendChild(el('div', { cls: 'state', text: doneQuery ? '"' + doneQuery + '"에 맞는 완료 요청이 없습니다. 더 오래된 요청이면 아래 [더 보기]를 눌러 주세요.'
      : '필터에 맞는 완료 요청이 없습니다. 위의 칩을 다시 눌러 필터를 풀어 주세요.' }));
  } else {
    var ul = el('ul', { cls: 'reqs' });
    shown.forEach(function (x) { ul.appendChild(doneRowEl(x)); });
    list.appendChild(ul);
  }
  var more = el('button', { cls: 'btn', type: 'button', text: DONE_STEP + '일 더 보기' });
  more.addEventListener('click', function () { doneDays += DONE_STEP; more.disabled = true; more.textContent = '불러오는 중…'; loadDone(); });
  list.appendChild(el('div', { cls: 'more-row' }, [more]));
  markActive();
}

function doneRowEl(x) {
  var hasFolder = !!folderIdOf(x);
  var link = hasFolder
    ? el('a', { cls: 'open-folder', href: x.designFile, target: '_blank', rel: 'noopener', text: '폴더 열기' })
    : el('span', { cls: 'path', text: '폴더 링크 없음' });
  var li = el('li', { cls: 'req drow' + (hasFolder ? '' : ' no-folder'), 'data-key': x.key, tabindex: hasFolder ? '0' : '-1',
    style: '--shade:' + SHADE[x.country], title: hasFolder ? '눌러서 수정본 올리기 (이미지를 끌어다 놓아도 됨)' : 'N열에 폴더 링크가 없어 수정본을 올릴 수 없습니다' }, [
    el('div', null, [el('span', { cls: 'date', text: shortDate(x.uploadDate) }), el('span', { cls: 'date-label', text: '업로드' })]),
    el('div', { style: 'min-width:0' }, [
      el('div', { cls: 'title' }, [
        countryBadge(x.country),
        el('span', { cls: 'branch', text: x.branchFolder || x.branch }),
        el('span', { cls: 'purpose' + (x.purpose === '인쇄용' ? ' print' : ''), text: x.purpose }),
        el('span', { cls: 'event ev-' + x.eventKey, text: x.eventLabel.replace(/^\d+월 /, '') })
      ]),
      el('div', { cls: 'kw', text: x.keyword })
    ]),
    el('div', { cls: 'where' }, [
      rowSheetBtn(x.row), el('span', { cls: 'mins', text: x.minutes != null ? x.minutes + '분' : '소요시간 없음' }), link])
  ]);
  if (hasFolder) {
    li.addEventListener('click', function (e) { if (!e.target.closest('a, button')) openRevision(x); });
    li.addEventListener('keydown', function (e) { if (e.key === 'Enter' && e.target === li) openRevision(x); });
  }
  return li;
}

function doneByKey(key) { return S.doneData && S.doneData.items.filter(function (x) { return x.key === key; })[0]; }
