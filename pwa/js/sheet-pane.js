/**
 * sheet-pane.js — 협업 시트 칸
 * 오른쪽에 협업 시트를 띄우기·행으로 이동·폭 조절, 요약 줄의 [협업 시트 열기], 행의 [시트 N행].
 *
 * 화면 파일은 모듈 도구 없이 <script> 순서대로 읽힌다 (index.html). 함수는 파일끼리 공유되고, 함께 쓰는 상태는 state.js 의 S 에 있다.
 */
/** 협업 시트 열기 — 작업 중 시선이 머무는 요약 줄에 둔다 (상단 구석의 흐린 링크는 잘 안 보였음) */
function sheetButton(url) {
  if (!url) return null;
  var icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.setAttribute('viewBox', '0 0 16 16'); icon.setAttribute('width', '15'); icon.setAttribute('height', '15'); icon.setAttribute('aria-hidden', 'true');
  icon.innerHTML = '<rect x="1.5" y="1.5" width="13" height="13" rx="2.5" fill="#188038"/>' +
    '<path d="M4 6h8M4 9h8M4 12h8M7.5 6v6" stroke="#fff" stroke-width="1.2" fill="none"/>';
  var open = sheetIsOpen();
  var btn = el('button', { cls: 'sheet-btn sheet-toggle', type: 'button', title: '협업 시트를 이 화면 오른쪽에 열기 · 닫기' },
    [icon, open ? '협업 시트 닫기' : '협업 시트 열기']);
  btn.addEventListener('click', function () { if (sheetIsOpen()) closeSheet(); else openSheet(); });
  var tab = el('a', { cls: 'sheet-tab', href: url, target: '_blank', rel: 'noopener', title: '협업 시트를 새 탭에서 열기', text: '↗' });
  return el('span', { cls: 'sheet-group' }, [btn, tab]);
}

// 시트는 브라우저에 로그인된 본인 계정으로 열린다 — 앱에 연결된 계정(authuser)을 지정해 다른 계정으로 열리는 것을 막는다.
var SHEET_W_KEY = 'sheetWidth';

function sheetIsOpen() { return document.body.classList.contains('sheet-open'); }

function sheetSrc(row, tabGid) {
  var q = S.account.email ? '?authuser=' + encodeURIComponent(S.account.email) : '';
  var gid = tabGid != null ? tabGid : S.current && S.current.sheetGid != null ? S.current.sheetGid : 0;
  return S.current.sheetUrl + q + '#gid=' + gid + (row ? '&range=A' + row : '');
}

/** row: 시트 행 번호를 주면 그 행으로 이동 (이미 열려 있으면 다시 불러오지 않고 # 부분만 바꿔 이동) */
function openSheet(row, tabGid) {
  if (!S.current || !S.current.sheetUrl || S.current.sheetUrl === '#') return;
  var f = $('spFrame'), src = sheetSrc(row, tabGid);
  if (!f.getAttribute('src') || row || f.getAttribute('src').split('#')[0] !== src.split('#')[0]) f.setAttribute('src', src);
  $('spTab').href = src;
  $('sheetPane').hidden = false;
  document.body.classList.add('sheet-open');
  syncSheetButtons();
}

function closeSheet() {
  $('sheetPane').hidden = true;
  document.body.classList.remove('sheet-open');
  syncSheetButtons();
}

function syncSheetButtons() {
  var open = sheetIsOpen();
  Array.prototype.forEach.call(document.querySelectorAll('.sheet-toggle'), function (b) {
    b.lastChild.textContent = open ? '협업 시트 닫기' : '협업 시트 열기';
  });
}

function setSheetWidth(px, save) {
  var max = Math.max(360, window.innerWidth - 420); // 목록 자리는 최소 420px 남긴다
  px = Math.round(Math.min(Math.max(px, 360), max));
  document.documentElement.style.setProperty('--sheet', px + 'px');
  if (save) store(SHEET_W_KEY, String(px));
}

(function initSheetPane() {
  var saved = parseInt(store(SHEET_W_KEY), 10);
  if (saved) setSheetWidth(saved, false);
  $('spClose').addEventListener('click', closeSheet);
  $('spReload').addEventListener('click', function () { load(); });
  // 경계 끌어서 폭 조절 — 끄는 동안 시트(iframe)가 마우스를 가로채지 않게
  var handle = $('spResize');
  handle.addEventListener('pointerdown', function (e) {
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    document.body.classList.add('sp-dragging');
    var move = function (ev) { setSheetWidth(window.innerWidth - ev.clientX, false); };
    var up = function (ev) {
      handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', up);
      document.body.classList.remove('sp-dragging');
      setSheetWidth(window.innerWidth - ev.clientX, true);
    };
    handle.addEventListener('pointermove', move); handle.addEventListener('pointerup', up);
  });
})();

/** 행의 [시트 N행] — 오른쪽 시트 칸을 열고 그 행으로 이동 */
function rowSheetBtn(row, tabGid) {
  if (!row || !S.current || !S.current.sheetUrl || S.current.sheetUrl === '#') return null;
  var b = el('button', { cls: 'row-sheet', type: 'button', title: '협업 시트에서 이 요청의 행(' + row + '행) 보기', text: '시트 ' + row + '행' });
  b.addEventListener('click', function (e) { e.stopPropagation(); openSheet(row, tabGid); });
  return b;
}
