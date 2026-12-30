/**
 * account.js — 로그인 상태
 * 어느 구글 계정으로 연결됐는지 확인·표시, 계정 메뉴, 서버 주소 설정 화면.
 *
 * 화면 파일은 모듈 도구 없이 <script> 순서대로 읽힌다 (index.html). 함수·전역 변수는 파일끼리 공유된다.
 */
// 로그인·로그아웃은 크롬의 구글 계정이 담당한다. 앱은 "지금 어떤 계정으로 연결됐는지"를 확인해 보여줄 뿐.
//  - 연결 직후, 메뉴의 "다시 확인", 창으로 돌아올 때(5분 넘게 지났으면) apiWhoAmI 로 확인
//  - 실패(로그아웃·세션 만료) → 빨간 줄 + 다시 연결, 회사 계정 아님 → 주황 줄, 계정이 바뀜 → 목록 다시 불러오기
var COMPANY_DOMAIN = /(^|\.)daplan\.com$/;

var RECHECK_MS = 5 * 60 * 1000;

var account = { state: 'checking', email: '', checkedAt: null, error: '' };

function setAccount(patch) {
  Object.keys(patch).forEach(function (k) { account[k] = patch[k]; });
  renderAccount();
}

function renderAccount() {
  var a = account;
  $('acctDot').className = 'dot ' + a.state;
  $('acctName').textContent = a.email || (a.state === 'fail' ? '로그인 확인 필요' : '연결 중');
  $('acct').title = a.email ? a.email + ' 계정으로 연결됨' : '';
  $('menuEmail').textContent = a.email || (a.state === 'fail' ? '연결되지 않음' : '확인 중…');
  var time = a.checkedAt ? a.checkedAt.toTimeString().slice(0, 5) + ' 확인' : '';
  $('menuState').textContent = {
    ok: '회사 계정으로 연결됨 · ' + time,
    warn: '회사 계정(@daplan.com)이 아닙니다 · ' + time,
    fail: '로그인이 풀렸거나 서버에 연결할 수 없습니다',
    checking: '확인하는 중…'
  }[a.state] || '';

  var bar = $('authBar');
  bar.innerHTML = '';
  if (a.state === 'fail' && bridge) {
    var again = el('button', { cls: 'btn', type: 'button', text: '다시 연결' });
    again.addEventListener('click', connect);
    bar.appendChild(el('div', { cls: 'notice-bar fail' }, [
      el('span', { text: '회사 계정 로그인이 풀렸거나 서버에 연결할 수 없습니다. 크롬에서 구글에 다시 로그인한 뒤 다시 연결해 주세요.' }), again]));
  } else if (a.state === 'warn') {
    bar.appendChild(el('div', { cls: 'notice-bar warn' }, [
      el('span', { text: a.email + ' 은(는) 회사 계정이 아닙니다. 회사 계정(@daplan.com)으로 로그인된 크롬 프로필에서 앱을 열어 주세요.' })]));
  }
}

/** apiWhoAmI 로 현재 계정 확인. 응답이 없으면(세션 만료 등) 15초 뒤 실패로 본다 */
function checkAccount() {
  if (!bridge) return Promise.resolve();
  setAccount({ state: 'checking' });
  var timeout = new Promise(function (_, rej) { setTimeout(function () { rej(new Error('응답 없음')); }, 15000); });
  return Promise.race([call('apiWhoAmI'), timeout])
    .then(function (me) {
      var prev = account.email;
      setAccount({ email: me.email || '', state: COMPANY_DOMAIN.test(me.domain || '') ? 'ok' : 'warn', checkedAt: new Date(), error: '' });
      if (prev && me.email && prev !== me.email && current) load(); // 다른 계정으로 바뀌었으면 목록도 새로
    })
    .catch(function (e) { setAccount({ state: 'fail', error: e.message, checkedAt: new Date() }); });
}

function toggleMenu(open) {
  var m = $('acctMenu');
  open = open === undefined ? m.hidden : open;
  m.hidden = !open;
  $('acct').setAttribute('aria-expanded', String(open));
}

function showSetup(error) {
  $('lead').innerHTML = '';
  $('problems').hidden = true;
  var input = el('input', { type: 'url', id: 'execInput', placeholder: 'https://script.google.com/a/macros/…/exec' });
  input.value = store('execUrl') || DEFAULT_EXEC_URL;
  var btn = el('button', { cls: 'btn primary', type: 'button', text: '연결' });
  btn.addEventListener('click', function () {
    var v = input.value.trim();
    if (!/^https:\/\/script\.google\.com\/.+\/exec$/.test(v) && !/^http:\/\/(127\.0\.0\.1|localhost):\d+\/exec$/.test(v)) {
      input.focus(); input.setCustomValidity('…/exec 로 끝나는 웹앱 주소를 넣어 주세요'); input.reportValidity(); return;
    }
    store('execUrl', v);
    connect();
  });
  input.addEventListener('input', function () { input.setCustomValidity(''); });
  input.addEventListener('keydown', function (e) { if (e.key === 'Enter') btn.click(); });
  var box = el('div', { cls: 'setup' }, [
    el('h2', { text: '서버 연결' }),
    el('p', { text: 'Apps Script 배포 관리에 있는 웹앱 주소를 붙여넣어 주세요. 이 PC의 이 앱에만 저장됩니다.' }),
    el('label', { for: 'execInput', text: '웹앱 주소' }),
    el('div', { cls: 'row' }, [input, btn]),
    error ? el('div', { cls: 'err', text: error }) : null,
    // 처음 쓰는 계정은 Apps Script 권한 승인이 필요한데, 숨은 창 안에서는 승인 화면을 띄울 수 없다 → 새 탭에서 한 번 승인
    error && input.value ? el('p', { style: 'margin:12px 0 0;font-size:13px' }, [
      '처음 사용하는 계정이라면 ',
      el('a', { href: input.value, target: '_blank', rel: 'noopener', text: '웹앱을 새 탭에서 열어', style: 'color:var(--rose);font-weight:700' }),
      ' 로그인과 권한 승인을 한 번 마친 뒤 다시 연결해 주세요.'
    ]) : null
  ]);
  var list = $('list');
  list.innerHTML = '';
  list.appendChild(box);
  input.focus();
}
