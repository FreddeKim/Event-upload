/**
 * Core.gs — 순수 로직 (Apps Script 전역 객체 사용 금지)
 *
 * 시트의 2차원 배열(getDisplayValues 결과)을 받아
 *  - 헤더 행/열 위치 탐색
 *  - 요청 행 해석 (국가·연월·회차·용도)
 *  - 내 미완료 팝업 요청 필터링
 * 을 수행한다. Apps Script / Node / 브라우저(PWA) 어디서든 그대로 동작하도록
 * 외부 의존성 없이 작성한다.
 */
var CORE = (function () {
  // 배포 버전 — Code.gs 의 CODE_VERSION, Index.html 의 CLIENT_VERSION 과 항상 같게 (tests/version.test.js 가 검사)
  var VERSION = '2026.12.31-4';

  var COUNTRY_BY_ACCOUNT = {
    drevers_jp: '일본',
    drevers_cn: '중국',
    drevers_th: '태국',
    drevers_tw: '대만',
    drevers_global: '영어'
  };

  // 헤더 매칭 규칙: 셀의 첫 줄만(둘째 줄은 "(*형식: …)" 같은 설명), 공백 제거 후 비교. prefix=true 면 접두어 일치.
  // 키워드는 '키워드(시술…)' 열 — 회사 시트에는 그 앞에 숨겨진 '키워드(지역)' 열이 있어 구분해야 한다.
  var COLUMN_RULES = {
    requestDate: { label: '요청일자' },
    uploadDate: { label: '업로드일자' },
    channel: { label: '채널구분' },
    account: { label: '아이디' },
    branch: { label: '지점' },
    keyword: { label: '키워드(시술', prefix: true },
    note: { label: '요청사항' },
    team: { label: '팀' },
    owner: { label: '담당' },
    plan: { label: '상세기획안' },
    designFile: { label: '디자인파일' },
    designer: { label: '디자이너' },
    done: { label: '작업완료' },
    minutes: { label: '작업소요', prefix: true }
  };
  var REQUIRED_COLUMNS = ['uploadDate', 'channel', 'account', 'branch', 'keyword',
    'designFile', 'designer', 'done', 'minutes'];

  var HEADER_SCAN_ROWS = 40;

  function norm(s) {
    return String(s == null ? '' : s).replace(/\s+/g, '');
  }

  /** 헤더 행 인덱스(0-based)와 열 인덱스 맵을 찾는다. */
  function findHeader(values) {
    var limit = Math.min(values.length, HEADER_SCAN_ROWS);
    for (var r = 0; r < limit; r++) {
      var cells = values[r].map(function (v) { return norm(String(v == null ? '' : v).trim().split('\n')[0]); });
      if (cells.indexOf('디자이너') === -1 || cells.indexOf('작업완료') === -1) continue;

      var cols = {};
      Object.keys(COLUMN_RULES).forEach(function (key) {
        var rule = COLUMN_RULES[key];
        for (var c = 0; c < cells.length; c++) {
          var hit = rule.prefix ? cells[c].indexOf(rule.label) === 0 : cells[c] === rule.label;
          if (hit) { cols[key] = c; break; }
        }
      });
      var missing = REQUIRED_COLUMNS.filter(function (k) { return cols[k] === undefined; });
      if (missing.length) {
        throw new Error('헤더에서 필수 열을 찾지 못했습니다: ' +
          missing.map(function (k) { return COLUMN_RULES[k].label; }).join(', '));
      }
      return { rowIndex: r, cols: cols };
    }
    throw new Error('상위 ' + HEADER_SCAN_ROWS + '행 안에서 헤더 행(디자이너/작업완료)을 찾지 못했습니다.');
  }

  /** "2026-11-27", "2026. 11. 27", "2026/11/27" → {y, m, d} */
  function parseDate(s) {
    var m = String(s || '').match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
    if (!m) return null;
    return { y: +m[1], m: +m[2], d: +m[3] };
  }

  /**
   * 이벤트 종류 규칙표 — 키워드(test)로 종류를 정하고, 국가 폴더 아래 두 칸(이벤트 폴더 / 하위 폴더)을 정한다.
   *   팝업: 02.팝업이벤트 / NN.팝업n차   (하위 = 회차)
   *   상시: 04.상시이벤트 / 01.평일한정이벤트 · 02.첫방문이벤트 · 03.오픈이벤트
   * folder/sub 는 새로 만들 때 쓸 이름, folderMatch/subMatch 는 기존 폴더 판정(공백 무시).
   * 위에서부터 먼저 맞는 종류를 쓴다. 새 종류는 여기 한 줄 추가로 끝.
   */
  var EVENT_TYPES = [
    { key: 'popup', name: '팝업', test: /팝업/, folder: '02.팝업이벤트', folderMatch: /팝업이벤트/, needsRound: true },
    { key: 'weekday', name: '평일한정', test: /평일/, folder: '04.상시이벤트', folderMatch: /상시이벤트/,
      sub: '01.평일한정이벤트', subMatch: /평일/ },
    { key: 'firstVisit', name: '첫방문', test: /첫방문/, folder: '04.상시이벤트', folderMatch: /상시이벤트/,
      sub: '02.첫방문이벤트', subMatch: /첫방문/ },
    { key: 'open', name: '오픈', test: /오픈/, folder: '04.상시이벤트', folderMatch: /상시이벤트/,
      sub: '03.오픈이벤트', subMatch: /오픈/ },
    // 월이벤트: 하위 칸 없이 바로 지점 (01.월이벤트 / 지점 / 용도). "12월 이벤트 첫방문"처럼 겹칠 수 있어 맨 마지막에 둔다
    { key: 'monthly', name: '월이벤트', test: /월이벤트/, folder: '01.월이벤트', folderMatch: /월이벤트/ }
  ];

  function eventTypeOf(keyword) {
    var text = norm(keyword);
    for (var i = 0; i < EVENT_TYPES.length; i++) if (EVENT_TYPES[i].test.test(text)) return EVENT_TYPES[i];
    return null;
  }

  /**
   * 용도(인쇄용/리사이징)는 C열 채널 구분이 기준: "인쇄용(A4)" → 인쇄용, "인스타(해외)" 등 그 외 → 리사이징.
   * C열이 비어 있을 때만 키워드("인쇄" 포함 여부)로 판단한다.
   */
  function purposeOf(channel, keyword) {
    var ch = norm(channel);
    if (ch) return /인쇄/.test(ch) ? '인쇄용' : '리사이징';
    return /인쇄/.test(String(keyword || '')) ? '인쇄용' : '리사이징';
  }

  /** 키워드에서 월/회차/이벤트 종류 추출 (용도는 purposeOf 가 C열 기준으로 정함) */
  function parseKeyword(kw) {
    var text = String(kw || '');
    var month = text.match(/(\d{1,2})\s*월/);
    var round = text.match(/팝업\s*(\d+)\s*차/);
    return {
      month: month ? +month[1] : null,
      round: round ? +round[1] : null,
      purpose: /인쇄/.test(text) ? '인쇄용' : '리사이징',
      event: eventTypeOf(text)
    };
  }

  /**
   * 업로드일자와 키워드 월로 연월 폴더(YYMM)를 계산.
   * 키워드 월이 업로드 월보다 6개월 넘게 앞서면 다음 해로 본다.
   * (12월 업로드 + "1월 팝업" → 다음 해 1월, 12월 업로드 + "11월 팝업" → 같은 해)
   */
  function computeYYMM(uploadDate, month) {
    if (!uploadDate || !month) return null;
    var year = uploadDate.y;
    if (month - uploadDate.m < -6) year += 1;
    else if (month - uploadDate.m > 6) year -= 1;
    return String(year).slice(2) + (month < 10 ? '0' : '') + month;
  }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  /**
   * 시트 지점값 → 드라이브 지점 폴더명.
   * 실제 폴더는 지점명만 쓴다: "24. 닥터에버스 광주상무" → "광주상무"
   */
  function branchFolderName(branch) {
    return String(branch || '')
      .replace(/^\s*\d+\s*\.\s*/, '')
      .replace(/^\s*(닥터에버스|dr\.?\s*evers)\s*/i, '')
      .trim();
  }

  /** 한 행을 요청 객체로 해석. issues 에 처리 불가 사유를 담는다. */
  function parseRow(row, cols, rowNumber) {
    function get(key) {
      return cols[key] === undefined ? '' : String(row[cols[key]] || '').trim();
    }
    var t = {
      row: rowNumber,
      requestDate: get('requestDate'),
      uploadDate: get('uploadDate'),
      channel: get('channel'),
      account: get('account'),
      branch: get('branch'),
      keyword: get('keyword'),
      note: get('note'),
      owner: get('owner'),
      designer: get('designer'),
      done: get('done'),
      designFile: get('designFile'),
      minutes: get('minutes'),
      planUrl: (get('plan').match(/https?:\/\/\S+/) || [''])[0]
    };
    t.key = [t.requestDate, t.uploadDate, t.account, t.branch, t.keyword].join('|');

    var kw = parseKeyword(t.keyword);
    var up = parseDate(t.uploadDate);
    t.country = COUNTRY_BY_ACCOUNT[t.account.toLowerCase()] || null;
    t.month = kw.month;
    t.round = kw.round;
    t.purpose = purposeOf(t.channel, t.keyword);
    t.yymm = computeYYMM(up, kw.month);
    t.roundFolder = kw.round ? pad2(kw.round) + '.팝업' + kw.round + '차' : null;
    t.branchFolder = branchFolderName(t.branch);
    var ev = kw.event;
    t.eventKey = ev ? ev.key : null;
    t.eventName = ev ? ev.name : null;
    t.eventFolder = ev ? ev.folder : null;
    t.subFolder = !ev ? null : ev.needsRound ? t.roundFolder : (ev.sub || null); // 월이벤트는 하위 칸 없음
    // 화면 표시용: "12월 팝업 1차", "12월 평일한정"
    t.eventLabel = ev ? (kw.month ? kw.month + '월 ' : '') + ev.name + (ev.needsRound && kw.round ? ' ' + kw.round + '차' : '') : '';

    t.issues = [];
    if (!t.country) t.issues.push('아이디로 국가를 알 수 없음: "' + t.account + '"');
    if (!up) t.issues.push('업로드 일자 형식 오류: "' + t.uploadDate + '"');
    if (!kw.month) t.issues.push('키워드에 "N월"이 없음');
    if (ev && ev.needsRound && !kw.round) t.issues.push('키워드에 "팝업 N차"가 없음');
    if (!t.branchFolder) t.issues.push('지점명을 알 수 없음: "' + t.branch + '"');
    return t;
  }

  /**
   * 시트 값 전체 → { tasks, problems, excludedCount, headerRow }
   *  tasks    : 내 미완료 팝업 요청 (처리 가능)
   *  problems : 내 미완료 요청이지만 경로 계산 불가
   */
  function buildTaskList(values, designerName) {
    var header = findHeader(values);
    var me = norm(designerName);
    var tasks = [], problems = [], excluded = { done: 0, homepage: 0, otherDesigner: 0, notPopup: 0 };

    for (var r = header.rowIndex + 1; r < values.length; r++) {
      var row = values[r];
      if (!row.some(function (v) { return String(v).trim() !== ''; })) continue;

      var t = parseRow(row, header.cols, r + 1);
      if (norm(t.designer) !== me) { excluded.otherDesigner++; continue; }
      if (t.done) { excluded.done++; continue; }
      if (t.channel.indexOf('홈페이지') !== -1) { excluded.homepage++; continue; }
      // 규칙표(EVENT_TYPES)에 없는 요청과 썸네일(회차 폴더 바로 아래 따로 모음)은 올리기 대상이 아님 → buildOtherList 에서 보여 줌
      if (!t.eventKey || t.channel.indexOf('썸네일') !== -1) { excluded.notPopup++; continue; }

      (t.issues.length ? problems : tasks).push(t);
    }

    tasks.sort(function (a, b) {
      return a.uploadDate < b.uploadDate ? -1 : a.uploadDate > b.uploadDate ? 1 : a.row - b.row;
    });
    return { tasks: tasks, problems: problems, excluded: excluded, headerRow: header.rowIndex + 1 };
  }

  // ───────────────────────── 그 밖의 업무 (보기 전용) ─────────────────────────

  var DOMESTIC_KINDS = [[/블로그/, '블로그'], [/카페/, '카페'], [/인스타/, '인스타'], [/플친|카카오/, '카카오']];

  function brandOf(branch) {
    if (/닥터에버스|dr\.?\s*evers/i.test(branch)) return '닥터에버스';
    return String(branch || '').replace(/^\s*\d+\s*\.\s*/, '').trim() || '기타';
  }

  /**
   * 올리기 대상(buildTaskList)이 아닌 내 미완료 업무.
   *  domestic=true  : 국내입력 탭의 모든 업무
   *  domestic=false : 글로벌입력 탭에서 홈페이지·썸네일·이벤트가 아닌 요청
   *  since(YYYY-MM-DD) 보다 업로드일이 오래된 것은 세기만 한다 (완료 표시를 빠뜨린 옛 행)
   */
  function buildOtherList(values, designerName, domestic, since) {
    var header = findHeader(values), me = norm(designerName), items = [], old = 0;
    for (var r = header.rowIndex + 1; r < values.length; r++) {
      if (norm(values[r][header.cols.designer]) !== me || !me) continue;
      var t = parseRow(values[r], header.cols, r + 1);
      if (t.done) continue;
      if (!domestic && t.eventKey && !/홈페이지|썸네일/.test(t.channel)) continue;
      var dk = dateKey(t.uploadDate);
      if (since && dk && dk < since) { old++; continue; }
      var kind = /홈페이지/.test(t.channel) ? '홈페이지' : t.channel || '기타';
      if (domestic) DOMESTIC_KINDS.some(function (k) { if (k[0].test(t.channel)) { kind = k[1]; return true; } });
      items.push({
        key: (domestic ? '국내|' : '해외|') + t.key, row: t.row, domestic: !!domestic, uploadDate: t.uploadDate, dateKey: dk,
        channel: t.channel, purpose: kind, account: t.account, branch: t.branch, branchFolder: t.branchFolder, brand: brandOf(t.branch),
        country: domestic ? '국내' : t.country || '기타', eventName: domestic ? null : t.eventName, keyword: t.keyword, note: t.note,
        planUrl: t.planUrl, resolved: null
      });
    }
    items.sort(function (a, b) { return a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : a.row - b.row; });
    return { items: items, old: old };
  }

  /** 같은 계정이 가장 최근에 완료한 카페 업무의 폴더 ID (카페는 계정마다 저장 방식이 달라 지난번을 따름). 없으면 '' */
  function lastCafeFolder(values, account) {
    var header = findHeader(values), best = '', bestKey = '';
    for (var r = header.rowIndex + 1; r < values.length; r++) {
      var row = values[r];
      if (norm(row[header.cols.account]).toLowerCase() !== norm(account).toLowerCase() || !/카페/.test(row[header.cols.channel])) continue;
      var id = folderIdFromUrl(row[header.cols.designFile]), dk = dateKey(row[header.cols.uploadDate]);
      if (id && dk >= bestKey) { best = id; bestKey = dk; }
    }
    return best;
  }

  /**
   * 국내 업무 → 경로 칸. 규칙을 모르면 null.
   *  블로그        : 2026_블로그별 디자인파일 / 12월 / 블로그 / 12/24 / 261224_아이디_키워드
   *  카페(date)    : 블로그와 같은 날짜 폴더
   *  카페(branch)  : … / 12월 / 카페게시판 / 광교 / 261224_아이디_키워드
   */
  function domesticSpec(t, cafeStyle) {
    var d = parseDate(t.uploadDate), account = norm(t.account).toLowerCase();
    if (!d || !account || !norm(t.keyword)) return null;
    var byDate = t.purpose === '블로그' || (t.purpose === '카페' && cafeStyle === 'date');
    if (!byDate && !(t.purpose === '카페' && /^branch/.test(cafeStyle) && t.branchFolder)) return null;
    var letters = function (s) { return String(s).toLowerCase().replace(/[^0-9a-z가-힣]/g, ''); };
    var head = String(d.y).slice(2) + pad2(d.m) + pad2(d.d) + '_' + account;
    var label = head + '_' + t.keyword.replace(/\s+/g, ' ').trim(), kw = letters(t.keyword.replace(/^\s*\d+월\s*/, '')) || letters(t.keyword); // "12월 팝업 3차" → 폴더는 "팝업 3차"인 경우가 있음
    var is = function (name) { return function (n) { return norm(n) === name; }; };
    return [
      { level: '연도', label: d.y + '_블로그별 디자인파일', match: function (n) { return norm(n).indexOf(d.y + '_블로그별') === 0; } },
      { level: '월', label: d.m + '월', match: is(d.m + '월') },
      { level: '구분', label: byDate ? '블로그' : '카페게시판', match: is(byDate ? '블로그' : '카페게시판') },
      byDate ? { level: '날짜', label: d.m + '/' + d.d, match: is(d.m + '/' + d.d) }
        // "부평(단독)", "광주상무"(시트는 "광주")처럼 뒤에 글자가 더 붙은 폴더도 같은 지점
        : { level: '지점', label: t.branchFolder, exact: is(norm(t.branchFolder)), match: function (n) { return norm(n).indexOf(norm(t.branchFolder)) === 0; } },
      // 키워드는 띄어쓰기·기호를 빼고 비교, 앞에 지점명이 붙은 것도 인정 ("…_인천_리프테라2")
      { level: '작업', label: label, exact: function (n) { return letters(n) === letters(label); },
        match: function (n) { n = norm(n).toLowerCase(); return n.indexOf(head + '_') === 0 && letters(n.slice(head.length)).indexOf(kw) >= 0; } }
    ];
  }

  function resolveDomestic(t, rootId, listChildren, cafeStyle) {
    var spec = domesticSpec(t, cafeStyle);
    if (!spec) return null;
    var r = walkPath(spec, rootId, listChildren), last = spec.length - 1;
    var home = String(cafeStyle || '').split(':')[1]; // 지난번에 두었던 폴더 이름
    if (spec[last - 1].level !== '지점' || !home || spec[last - 1].match(home) || r.status !== 'create') return r;
    // 지난번 폴더가 지점 폴더가 아니다: 지점 안 게시판 폴더(맘스팡·수다방)이거나 전혀 다른 곳(대행사업) → 다른 곳이면 짐작하지 않음
    if (r.firstNewIndex !== last) return null;
    var hits = [], homeSub = null;
    listChildren(r.lastExistingId).filter(function (f) { return !/^\d{6}/.test(norm(f.name)); }).slice(0, 5).forEach(function (sub) {
      if (norm(sub.name) === norm(home)) homeSub = sub;
      listChildren(sub.id).forEach(function (f) { if (spec[last].match(f.name)) hits.push({ sub: sub, f: f }); });
    });
    // 같은 작업 폴더가 게시판마다 있으면 지난번에 쓴 게시판 쪽
    if (hits.length > 1) hits = hits.filter(function (h) { return h.sub === homeSub; });
    var hit = hits.length === 1 ? hits[0] : null, sub = hit ? hit.sub : homeSub;
    if (!sub) return r;
    return { status: hit ? 'ready' : 'create', firstNewIndex: hit ? -1 : last + 1, targetId: hit ? hit.f.id : null, lastExistingId: hit ? null : sub.id,
      segments: r.segments.slice(0, last).concat([
        { level: '게시판', name: sub.name, status: 'exists', id: sub.id },
        hit ? { level: '작업', name: hit.f.name, status: 'exists', id: hit.f.id } : r.segments[last]]) };
  }

  /**
   * 시트 P열에 등장하는 디자이너 이름 (요청이 많은 순). 디자이너 선택 목록 + 요청 이름 검증용.
   */
  function listDesigners(values) {
    var header = findHeader(values), count = {};
    for (var r = header.rowIndex + 1; r < values.length; r++) {
      var name = String(values[r][header.cols.designer] || '').trim();
      if (name) count[name] = (count[name] || 0) + 1;
    }
    return Object.keys(count).sort(function (a, b) { return (count[b] - count[a]) || a.localeCompare(b, 'ko'); });
  }

  /**
   * 어떤 디자이너의 요청을 보여줄지 결정.
   *  1) 화면에서 고른 이름(requested) — 시트에 있는 이름이어야 함
   *  2) 로그인 계정 → 이름 매칭표(map: { "a@daplan.com": "김준우" })
   *  3) 기본값(fallback)
   */
  function resolveDesigner(values, requested, email, map, fallback) {
    var names = listDesigners(values);
    if (requested) {
      if (names.indexOf(requested) < 0 && requested !== fallback) throw new Error('시트에 없는 디자이너입니다: ' + requested);
      return requested;
    }
    var mapped = map && email ? map[String(email).toLowerCase()] : null;
    return mapped || fallback;
  }

  /** 드라이브 폴더 링크 → 폴더 ID ("…/folders/ID", "…/folders/ID?usp=sharing" 등). 아니면 '' */
  function folderIdFromUrl(url) {
    var m = String(url || '').match(/\/folders\/([\w-]+)/);
    return m ? m[1] : '';
  }

  /**
   * 수정본 올리기: 이 폴더가 (고른 디자이너의) 완료된 요청의 N열 폴더인지 — 아무 폴더에나 올리지 못하게.
   */
  function isCompletedFolder(values, designerName, folderId) {
    if (!folderId) return false;
    return buildCompletedList(values, designerName).items.some(function (x) { return folderIdFromUrl(x.designFile) === folderId; });
  }

  /** "2026. 11. 7" 등 → "2026-11-07" (문자열 비교로 날짜 순서를 맞추기 위함). 해석 불가면 '' */
  function dateKey(s) {
    var d = parseDate(s);
    return d ? d.y + '-' + pad2(d.m) + '-' + pad2(d.d) : '';
  }

  /**
   * 완료 탭: 내가 완료한 이벤트 요청 (업로드일이 since 이후). 최신순.
   *  since: "YYYY-MM-DD" (없으면 전체)
   * 반환: { items: [...], totalMinutes }
   */
  function buildCompletedList(values, designerName, since) {
    var header = findHeader(values);
    var me = norm(designerName);
    var items = [];
    for (var r = header.rowIndex + 1; r < values.length; r++) {
      var row = values[r];
      if (!row.some(function (v) { return String(v).trim() !== ''; })) continue;
      var t = parseRow(row, header.cols, r + 1);
      if (norm(t.designer) !== me || !t.done || !t.eventKey) continue;
      if (t.channel.indexOf('홈페이지') !== -1) continue;
      var dk = dateKey(t.uploadDate);
      if (since && (!dk || dk < since)) continue;
      items.push({
        row: t.row, key: t.key, uploadDate: t.uploadDate, dateKey: dk,
        country: t.country, branch: t.branch, branchFolder: t.branchFolder, purpose: t.purpose,
        eventKey: t.eventKey, eventName: t.eventName, eventLabel: t.eventLabel, keyword: t.keyword,
        minutes: /^\d+$/.test(t.minutes) ? +t.minutes : null,
        designFile: t.designFile
      });
    }
    items.sort(function (a, b) { return a.dateKey < b.dateKey ? 1 : a.dateKey > b.dateKey ? -1 : b.row - a.row; });
    var total = items.reduce(function (s, x) { return s + (x.minutes || 0); }, 0);
    return { items: items, totalMinutes: total, since: since || null };
  }

  // ───────────────────────── 2단계: 드라이브 경로 해석 ─────────────────────────

  function roundOf(name) {
    var m = String(name || '').match(/팝업\s*(\d+)\s*차/);
    return m ? +m[1] : null;
  }

  /**
   * 요청 → 경로 칸 목록. 각 칸은 새로 만들 때 쓸 이름(label)과 기존 폴더 판정 함수(match)를 가진다.
   */
  function pathSpec(t) {
    var ev = eventTypeOf(t.keyword);
    // 이벤트 폴더 아래 칸: 팝업=회차, 상시=종류, 월이벤트=없음
    var sub = ev.needsRound
      ? [{ level: '회차', label: t.roundFolder, match: function (n) { return roundOf(n) === t.round; } }]
      : ev.sub
        ? [{ level: '종류', label: ev.sub, match: function (n) { return ev.subMatch.test(norm(n)); } }]
        : [];
    return [
      { level: '연월', label: t.yymm + '_SNS해외',
        match: function (n) { return norm(n).indexOf(t.yymm + '_') === 0; } },
      { level: '국가', label: t.country,
        match: function (n) { return norm(n) === norm(t.country); } },
      { level: '이벤트', label: ev.folder,
        match: function (n) { return ev.folderMatch.test(norm(n)); } }
    ].concat(sub, [
      { level: '지점', label: t.branchFolder,
        // 지점명만 쓴 폴더가 원칙이지만, 번호·브랜드가 붙은 옛 폴더도 같은 지점으로 인정
        match: function (n) { return norm(branchFolderName(n)) === norm(t.branchFolder); } },
      { level: '용도', label: t.purpose,
        match: function (n) { return norm(n) === norm(t.purpose); } }
    ]);
  }

  /**
   * 루트부터 한 칸씩 내려가며 기존 폴더를 찾는다.
   * listChildren(parentId) → [{id, name}] 는 호출하는 쪽(Apps Script / 테스트)이 주입.
   *
   * 반환 status
   *  - 'ready'     : 모든 칸 존재 → targetId 로 바로 업로드 가능
   *  - 'create'    : firstNewIndex 칸부터 새로 만들어야 함
   *  - 'ambiguous' : 한 칸에 후보가 2개 이상 → 업로드 차단, 사람이 정리해야 함
   */
  function resolvePath(t, rootId, listChildren) {
    var spec = pathSpec(t);
    // 회사 드라이브는 루트 바로 아래가 연도 폴더(2024~2027), 테스트 드라이브는 바로 연월 폴더 → 연도 폴더가 있는 곳에서만 한 칸 더 거친다
    if (listChildren(rootId).some(function (f) { return /^20\d\d$/.test(norm(f.name)); })) {
      var year = '20' + String(t.yymm).slice(0, 2);
      spec.unshift({ level: '연도', label: year, match: function (n) { return norm(n) === year; } });
    }
    return walkPath(spec, rootId, listChildren);
  }

  function walkPath(spec, rootId, listChildren) {
    var segments = [];
    var parentId = rootId;
    var status = 'ready';
    var firstNewIndex = -1;

    for (var i = 0; i < spec.length; i++) {
      var s = spec[i];
      if (status !== 'ready') {
        segments.push({ level: s.level, name: s.label, status: status === 'create' ? 'new' : 'unknown' });
        continue;
      }
      var hits = listChildren(parentId).filter(function (f) { return s.match(f.name); });
      if (hits.length > 1 && s.exact) { var same = hits.filter(function (f) { return s.exact(f.name); }); if (same.length === 1) hits = same; }
      if (hits.length === 1) {
        segments.push({ level: s.level, name: hits[0].name, status: 'exists', id: hits[0].id });
        parentId = hits[0].id;
      } else if (hits.length === 0) {
        status = 'create';
        firstNewIndex = i;
        segments.push({ level: s.level, name: s.label, status: 'new' });
      } else {
        status = 'ambiguous';
        segments.push({ level: s.level, name: s.label, status: 'ambiguous',
          candidates: hits.map(function (h) { return h.name; }) });
      }
    }
    return {
      status: status,
      segments: segments,
      firstNewIndex: firstNewIndex,
      targetId: status === 'ready' ? parentId : null,
      // 생성이 필요할 때 마지막으로 존재하는 부모 (3단계에서 여기부터 생성)
      lastExistingId: status === 'create' ? parentId : null
    };
  }

  // ───────────────────────── 3단계: 업로드 계획 ─────────────────────────

  var ALLOWED_EXT = /\.(jpe?g|png)$/i;

  /** resolvePath 결과 → 새로 만들 폴더 이름 목록 (위에서 아래 순서) */
  function foldersToCreate(resolved) {
    if (resolved.status !== 'create') return [];
    return resolved.segments.slice(resolved.firstNewIndex).map(function (s) { return s.name; });
  }

  /**
   * 올릴 파일 × 대상 폴더의 기존 파일 → 파일별 처리 방법
   *  create    : 새 파일
   *  overwrite : 같은 이름 기존 파일에 새 버전으로 덮어쓰기 (fileId)
   *  reject    : 올리지 않음 (reason)
   */
  function planUploads(files, existing) {
    var byName = {};
    (existing || []).forEach(function (f) { if (!byName[f.name]) byName[f.name] = f.id; });
    var seen = {};
    return files.map(function (f) {
      var p = { name: f.name, size: f.size };
      if (!ALLOWED_EXT.test(f.name)) {
        p.action = 'reject'; p.reason = 'JPG·PNG만 올릴 수 있습니다';
      } else if (seen[f.name]) {
        p.action = 'reject'; p.reason = '같은 이름의 파일을 두 번 넣었습니다';
      } else if (byName[f.name]) {
        p.action = 'overwrite'; p.fileId = byName[f.name];
      } else {
        p.action = 'create';
      }
      seen[f.name] = true;
      return p;
    });
  }

  // ───────────────────────── 4단계: 시트 완료 기입 ─────────────────────────

  /** "15" → 15. 1 이상의 정수(분)만 허용 */
  function parseMinutes(v) {
    var s = String(v == null ? '' : v).trim();
    if (!/^\d+$/.test(s) || +s < 1) throw new Error('작업 소요시간은 1 이상의 숫자(분)로 입력해 주세요.');
    return +s;
  }

  /**
   * 시트를 새로 읽은 값에서 key 로 행을 다시 찾아, 기입할 칸 목록을 만든다.
   * (화면을 띄운 뒤 정렬·행 추가로 위치가 바뀌었어도 올바른 행을 찾기 위함)
   * 반환: { row, writes: [{ row, col(1-based), value, label }] }
   */
  function planCompletion(values, key, designerName, folderUrl, minutes) {
    var header = findHeader(values);
    var mins = parseMinutes(minutes);
    if (!/^https:\/\/drive\.google\.com\/drive\/folders\/[\w-]+$/.test(String(folderUrl || ''))) {
      throw new Error('폴더 URL 형식이 올바르지 않습니다.');
    }

    var hits = [];
    for (var r = header.rowIndex + 1; r < values.length; r++) {
      var t = parseRow(values[r], header.cols, r + 1);
      if (t.key === key) hits.push(t);
    }
    if (!hits.length) throw new Error('시트에서 이 요청 행을 찾을 수 없습니다. 내용이 바뀌었을 수 있으니 새로고침 해 주세요.');
    if (hits.length > 1) {
      throw new Error('같은 내용의 요청 행이 ' + hits.length + '개 있습니다 (' +
        hits.map(function (h) { return h.row + '행'; }).join(', ') + '). 시트에서 직접 처리해 주세요.');
    }
    var t0 = hits[0];
    if (t0.done) throw new Error(t0.row + '행은 이미 작업완료(' + t0.done + ') 상태입니다.');
    if (norm(t0.designer) !== norm(designerName)) {
      throw new Error(t0.row + '행의 디자이너가 "' + t0.designer + '"(으)로 바뀌었습니다.');
    }

    var c = header.cols;
    return {
      row: t0.row,
      writes: [
        { row: t0.row, col: c.designFile + 1, value: folderUrl, label: '디자인파일' },
        { row: t0.row, col: c.done + 1, value: 'O', label: '작업완료' },
        { row: t0.row, col: c.minutes + 1, value: mins, label: '작업 소요시간' }
      ]
    };
  }

  /**
   * 기입 직후 시트를 다시 읽어 검증.
   * 기입과 동시에 누군가 정렬하면 행 번호가 어긋날 수 있으므로,
   * "이 요청 행에 우리가 쓴 값이 있는가" + "다른 요청 행에 잘못 쓰이지 않았는가"를 확인한다.
   * beforeValues: 기입 전에 읽은 값 — 그때 이미 같은 URL을 갖고 있던 다른 요청은 정상으로 본다.
   * 반환: { ok, row(현재 위치), wrongRows: [다른 요청인데 이 폴더 URL이 새로 들어간 행] }
   */
  function keysWithUrl(values, folderUrl) {
    var header = findHeader(values), keys = {};
    for (var r = header.rowIndex + 1; r < values.length; r++) {
      var t = parseRow(values[r], header.cols, r + 1);
      if (t.designFile === folderUrl) keys[t.key] = true;
    }
    return keys;
  }

  function verifyCompletion(beforeValues, afterValues, key, folderUrl) {
    var already = keysWithUrl(beforeValues, folderUrl);
    var header = findHeader(afterValues);
    var row = null, wrongRows = [];
    for (var r = header.rowIndex + 1; r < afterValues.length; r++) {
      var t = parseRow(afterValues[r], header.cols, r + 1);
      if (t.designFile !== folderUrl) continue;
      if (t.key === key) { if (t.done === 'O') row = t.row; }
      else if (!already[t.key]) wrongRows.push(t.row);
    }
    return { ok: row !== null && wrongRows.length === 0, row: row, wrongRows: wrongRows };
  }

  /**
   * 읽기 전용인가 (올리기·시트 기록 막기).
   *  - READ_ONLY 'on' → 항상 막음
   *  - 시트와 드라이브 중 한쪽만 테스트 → 항상 막음 (회사 시트에 테스트 폴더 링크가 적히는 사고 방지)
   *  - 둘 다 테스트 → 허용 / 둘 다 테스트가 아님 → READ_ONLY 가 'off' 일 때만 허용
   */
  function isReadOnly(cfg, test) {
    var flag = String(cfg.READ_ONLY || '').trim().toLowerCase();
    var testSheet = cfg.SHEET_ID === test.SHEET_ID, testRoot = cfg.ROOT_FOLDER_ID === test.ROOT_FOLDER_ID;
    if (flag === 'on' || testSheet !== testRoot) return true;
    return !testSheet && flag !== 'off';
  }

  /** Sheets API 는 행 끝의 빈 칸을 빼고 준다 → 모든 행을 같은 너비의 글자로 맞춤 (빈 행도 유지해 행 번호가 그대로) */
  function padRows(rows, width) {
    return (rows || []).map(function (row) {
      var out = [];
      for (var i = 0; i < width; i++) out.push(row[i] == null ? '' : String(row[i]));
      return out;
    });
  }

  return {
    VERSION: VERSION,
    padRows: padRows,
    buildOtherList: buildOtherList,
    lastCafeFolder: lastCafeFolder,
    resolveDomestic: resolveDomestic,
    isReadOnly: isReadOnly,
    EVENT_TYPES: EVENT_TYPES,
    buildCompletedList: buildCompletedList,
    folderIdFromUrl: folderIdFromUrl,
    isCompletedFolder: isCompletedFolder,
    listDesigners: listDesigners,
    resolveDesigner: resolveDesigner,
    dateKey: dateKey,
    purposeOf: purposeOf,
    eventTypeOf: eventTypeOf,
    verifyCompletion: verifyCompletion,
    COUNTRY_BY_ACCOUNT: COUNTRY_BY_ACCOUNT,
    parseMinutes: parseMinutes,
    planCompletion: planCompletion,
    foldersToCreate: foldersToCreate,
    planUploads: planUploads,
    pathSpec: pathSpec,
    resolvePath: resolvePath,
    findHeader: findHeader,
    parseDate: parseDate,
    parseKeyword: parseKeyword,
    computeYYMM: computeYYMM,
    branchFolderName: branchFolderName,
    parseRow: parseRow,
    buildTaskList: buildTaskList
  };
})();

if (typeof module !== 'undefined') module.exports = CORE;
