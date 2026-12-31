/**
 * common.js — 공통 도구
 * $·el(화면 요소 만들기)·store(이 PC 저장)·날짜/크기 표시·toast·국가 배지·요청 이름. 상태를 갖지 않는다.
 *
 * 화면 파일은 모듈 도구 없이 <script> 순서대로 읽힌다 (index.html). 함수는 파일끼리 공유되고, 함께 쓰는 상태는 state.js 의 S 에 있다.
 */
function $(id) { return document.getElementById(id); }

function el(tag, props, children) {
  var n = document.createElement(tag);
  if (props) Object.keys(props).forEach(function (k) {
    if (k === 'text') n.textContent = props[k];
    else if (k === 'cls') n.className = props[k];
    else if (k === 'style') n.style.cssText = props[k];
    else n.setAttribute(k, props[k]);
  });
  (children || []).forEach(function (c) { if (c) n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
  return n;
}

function fmtSize(b) {
  if (b < 1024 * 1024) return Math.max(1, Math.round(b / 1024)) + ' KB';
  return (b / 1024 / 1024).toFixed(1) + ' MB';
}

/** 업로드일까지 남은 날: 지남(빨강) · 오늘(로즈) · 내일(주황) · D-N(일주일 안) · 그 밖은 '업로드' */
function dueLabel(s) {
  var m = /(\d{4})\D+(\d{1,2})\D+(\d{1,2})/.exec(s || ''), text = '업로드', cls = '';
  if (m) {
    var now = new Date(), today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    var diff = Math.round((new Date(+m[1], +m[2] - 1, +m[3]) - today) / 86400000);
    if (diff < 0) { text = -diff + '일 지남'; cls = ' over'; }
    else if (diff === 0) { text = '오늘'; cls = ' today'; }
    else if (diff === 1) { text = '내일'; cls = ' soon'; }
    else if (diff < 7) text = 'D-' + diff;
  }
  return el('span', { cls: 'date-label' + cls, text: text });
}

function shortDate(s) { var m = /(\d{4})\D+(\d{1,2})\D+(\d{1,2})/.exec(s || ''); return m ? m[2].padStart(2, '0') + '.' + m[3].padStart(2, '0') : s; }

function store(k, v) { try { if (v === undefined) return localStorage.getItem(k) || ''; localStorage.setItem(k, v); } catch (e) { return ''; } }

// '2026.12.18-2' → 비교 가능한 숫자 (연월일 + 같은 날 순번)
function verNum(v) {
  var m = /^(\d{4})\.(\d{2})\.(\d{2})-(\d+)$/.exec(v || '');
  return m ? Number(m[1] + m[2] + m[3]) * 1000 + Number(m[4]) : 0;
}

function staleTime(at) {
  var d = new Date(at), today = new Date().toDateString() === d.toDateString();
  return (today ? '' : (d.getMonth() + 1) + '/' + d.getDate() + ' ') + d.toTimeString().slice(0, 5);
}

function fmtMinutes(m) {
  if (!m) return '0분';
  var h = Math.floor(m / 60), mm = m % 60;
  return (h ? h + '시간' : '') + (h && mm ? ' ' : '') + (mm || !h ? mm + '분' : '');
}

function folderIdOf(x) { var m = String((x && x.designFile) || '').match(/\/folders\/([\w-]+)/); return m ? m[1] : ''; }

/** 국가 배지 — 같은 지점·용도가 국가만 다르게 여러 줄 있으므로 지점명 바로 앞에 색으로 */
function countryBadge(c) { return el('span', { cls: 'cbadge', style: '--shade:' + (SHADE[c] || 'var(--muted)'), text: c }); }

function taskLabel(t) {
  return t.country + ' ' + (t.branchFolder || t.branch) + ' ' + t.purpose + ' (' + t.eventLabel + ')';
}

function toast(msg) {
  var t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(function () { t.hidden = true; }, 4000);
}

function shortErr(tx) { try { var m = JSON.parse(tx).error.message; return m ? ': ' + m : ''; } catch (e) { return ''; } }
