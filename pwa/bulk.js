/**
 * bulk.js — 폴더째 올리기: 끌어다 놓은 로컬 폴더·파일을 협업 시트 요청과 짝짓기 (화면 없는 순수 로직)
 *
 * 단서는 두 곳에서 읽는다.
 *  · 폴더 이름   [국가 폴더 /] 지점 / 인쇄용·리사이징 / images
 *  · 파일 이름   [영어]2611_잠실_26년 11월 1차) 제목…_SNS_2.jpg
 *                [중국번체]2611_잠실_26년 11월 3차) 제목…_인쇄(2열)_1.png
 *    → 국가(언어 태그) · 연월(2611) · 지점 · 월·차수(11월 1차) · 용도(SNS=리사이징 / 인쇄=인쇄용)
 * 파일 이름 단서가 폴더 단서보다 우선(더 구체적). 단서가 같은 파일끼리 한 묶음 = 요청 하나.
 * 하나로 정해지지 않으면 자동으로 고르지 않고 "직접 선택"으로 남긴다 (엉뚱한 요청에 올리는 사고 방지).
 *
 * 브라우저에서는 window.BULK, Node 테스트에서는 require('../pwa/bulk.js').
 */
(function (root) {
  var IMAGE = /\.(jpe?g|png)$/i;
  // 언어·국가 표기 → 시트 국가. 번체/간체를 먼저 (중국번체 = 대만)
  var COUNTRY_RULES = [
    [/번체|繁體|繁体/, '대만'], [/간체|简体|簡體/, '중국'],
    [/일본/, '일본'], [/중국/, '중국'], [/태국/, '태국'], [/대만/, '대만'], [/영어|글로벌/, '영어']
  ];
  var COUNTRY_CODES = { jp: '일본', japan: '일본', cn: '중국', china: '중국', th: '태국', thai: '태국', tw: '대만', taiwan: '대만', en: '영어', global: '영어' };
  var EVENT_WORDS = [[/팝업/, 'popup'], [/평일/, 'weekday'], [/첫\s*방문/, 'firstVisit'], [/오픈/, 'open'], [/월\s*이벤트/, 'monthly']];

  function norm(s) { return String(s || '').replace(/\s+/g, '').toLowerCase(); }
  /** "24. 닥터에버스 광주상무" · "광주상무점" → "광주상무" (Core.branchFolderName 과 같은 규칙 + 끝의 "점") */
  function branchKey(s) {
    return norm(String(s || '').replace(/^\s*\d+\s*[._-]\s*/, '').replace(/^\s*(닥터에버스|dr\.?\s*evers)\s*/i, '')).replace(/점$/, '');
  }
  /** 이름 속 지점: 정확히 같으면 그것, 아니면 이름 안에 들어 있는 지점 중 가장 긴 것 ("일본 광주상무점 (최종)" → 광주상무) */
  function branchIn(s, branchSet) {
    var exact = branchKey(s);
    if (branchSet[exact]) return exact;
    var text = norm(s), best = null;
    Object.keys(branchSet).forEach(function (b) { if (b.length >= 2 && text.indexOf(b) >= 0 && (!best || b.length > best.length)) best = b; });
    return best;
  }
  function purposeOfName(s) {
    if (/인쇄|print|a4/i.test(s)) return '인쇄용';
    if (/리사이[징즈]|resiz|sns|인스타|위챗|라인/i.test(s)) return '리사이징';
    return null;
  }
  function folderPurpose(s) {
    if (/인쇄/.test(s)) return '인쇄용';
    if (/리사이[징즈]|resiz/i.test(s) || /^sns$/i.test(String(s).trim())) return '리사이징';
    return null;
  }
  function countryOfName(s) {
    var text = String(s || '');
    for (var i = 0; i < COUNTRY_RULES.length; i++) if (COUNTRY_RULES[i][0].test(text)) return COUNTRY_RULES[i][1];
    var tokens = text.toLowerCase().split(/[^a-z]+/);
    for (var j = 0; j < tokens.length; j++) if (COUNTRY_CODES[tokens[j]]) return COUNTRY_CODES[tokens[j]];
    return null;
  }
  function eventOfName(s) {
    for (var i = 0; i < EVENT_WORDS.length; i++) if (EVENT_WORDS[i][0].test(s)) return EVENT_WORDS[i][1];
    return null;
  }
  /** "11월 1차", "팝업 2차", "팝업2차" → 차수. "10%추가할인+1회" 같은 숫자는 무시 */
  function roundOfName(s) {
    var m = /(?:월|팝업)\s*(\d{1,2})\s*차/.exec(s) || /(?:^|[^\d])(\d{1,2})\s*차(?:\)|\s|_|$)/.exec(s);
    return m ? +m[1] : null;
  }
  function monthOfName(s) { var m = /(?:^|[^\d])(\d{1,2})\s*월/.exec(s); return m && +m[1] >= 1 && +m[1] <= 12 ? +m[1] : null; }
  /** 맨 앞(언어 태그 뒤)의 4자리 연월 "2611" */
  function yymmOfName(s) { var m = /^(?:\[[^\]]*\])?\s*(\d{2})(0[1-9]|1[0-2])(?:_|\s|$)/.exec(s); return m ? m[1] + m[2] : null; }

  /** 이름 하나(폴더 또는 파일)에서 단서 */
  function cluesOf(name, branchSet, isFile) {
    var c = {};
    var text = isFile ? String(name).replace(/\.[^.]+$/, '') : String(name);
    // 파일 이름은 "_" 로 나뉜 칸 단위: 제목 칸의 우연한 단어보다 뒤쪽 칸(SNS / 인쇄(2열))이 우선
    var parts = isFile ? text.split('_') : [text];
    var tag = /^\[([^\]]+)\]/.exec(text);
    // 파일은 맨 앞 [언어] 태그가 있을 때만 국가로 인정 (제목 속 "일본" 같은 단어 오인 방지)
    c.country = tag ? countryOfName(tag[1]) : isFile ? null : countryOfName(text);
    parts.forEach(function (p) {
      // 파일은 짧은 칸만 (제목 속 단어 오인 방지), 폴더는 인쇄/리사이징을 직접 쓴 이름만 ("2612_SNS해외" 같은 상위 폴더 오인 방지)
      var pu = isFile ? (p.length <= 12 ? purposeOfName(p) : null) : folderPurpose(p);
      if (pu) c.purpose = pu;
      var b = branchIn(p, branchSet); if (b && (!isFile || p.length <= 20)) c.branch = b;
    });
    c.round = roundOfName(text);
    c.month = monthOfName(text);
    c.yymm = isFile ? yymmOfName(text) : (/^(\d{2})(0[1-9]|1[0-2])(?:_|\s|$)/.exec(text) || [])[0] || null;
    if (c.yymm) c.yymm = String(c.yymm).replace(/\D/g, '');
    c.event = eventOfName(text) || (c.round ? 'popup' : null); // "N차" 는 팝업에만 있음
    return c;
  }

  var FIELDS = ['country', 'branch', 'purpose', 'event', 'round', 'month', 'yymm'];

  /**
   * 파일 목록 → 묶음 목록.
   *  entries: [{ file, path }]  path = 놓은 폴더부터의 상대 경로
   *  tasks  : 남은 요청 (country, branch, branchFolder, purpose, eventKey, month, round, yymm, key …)
   *  base   : (선택) 요청 줄 위에 놓았을 때 그 요청의 단서. 이름에 없는 단서는 여기서 채우고,
   *           용도 외의 단서가 이름과 다르면 표시 (다른 국가·차수 파일이 섞인 경우)
   * 반환: { groups, ignored }
   *  group: { id, folder, clues, ownPurpose, mismatch, files, dupes, candidates, key, reason }
   */
  function groupEntries(entries, tasks, base) {
    var branchSet = {};
    (tasks || []).forEach(function (t) { var b = branchKey(t.branchFolder || t.branch); if (b) branchSet[b] = true; });

    var byId = {}, order = [], ignored = 0;
    entries.forEach(function (en) {
      var name = en.file && en.file.name || '';
      if (!IMAGE.test(name)) { ignored++; return; }
      var segs = String(en.path || name).split(/[\\/]/).filter(Boolean);
      segs.pop();
      // 폴더 단서 (안쪽 폴더가 우선) + 어디까지가 "요청 폴더"인지
      var fc = {}, cut = -1;
      segs.forEach(function (s, i) {
        var c = cluesOf(s, branchSet, false);
        FIELDS.forEach(function (k) { if (c[k] != null) fc[k] = c[k]; });
        if (c.branch || c.purpose) cut = i;
      });
      var nc = cluesOf(name, branchSet, true);
      // 파일 이름이 우선. 폴더와 다르면 표시만 하고 자동 선택은 하지 않음
      var clues = {}, mismatch = [];
      FIELDS.forEach(function (k) {
        if (nc[k] != null && fc[k] != null && nc[k] !== fc[k]) mismatch.push(k);
        clues[k] = nc[k] != null ? nc[k] : (fc[k] != null ? fc[k] : null);
      });
      var ownPurpose = clues.purpose;   // 이름에서 읽은 용도 (줄 위에 놓았을 때 둘로 나눌지 판단)
      if (base) FIELDS.forEach(function (k) {
        if (base[k] == null) return;
        if (clues[k] == null) clues[k] = base[k];
        else if (k !== 'purpose' && clues[k] !== base[k] && mismatch.indexOf(k) < 0) mismatch.push(k);
      });
      var folderPath = (cut >= 0 ? segs.slice(0, cut + 1) : segs).join('/') || '(놓은 파일)';
      // 같은 폴더라도 파일 이름 단서가 다르면 다른 요청 → 다른 묶음
      var sig = FIELDS.map(function (k) { return clues[k] == null ? '' : clues[k]; }).join('|');
      var id = folderPath + '#' + sig;
      var g = byId[id];
      if (!g) {
        g = byId[id] = { id: id, folder: folderPath, clues: clues, ownPurpose: ownPurpose, fromRow: !!base, mismatch: [], files: [], dupes: [], _seen: {} };
        order.push(g);
      }
      mismatch.forEach(function (k) { if (g.mismatch.indexOf(k) < 0) g.mismatch.push(k); });
      if (g._seen[name]) { g.dupes.push(name); return; }   // 같은 이름은 한 요청 폴더에 하나만
      g._seen[name] = true;
      g.files.push(en.file);
    });

    order.forEach(function (g) {
      delete g._seen;
      // 화면 호환: 예전 필드
      g.branch = g.clues.branch; g.purpose = g.clues.purpose; g.country = g.clues.country; g.event = g.clues.event;
      g.files.sort(function (a, b) { return a.name.localeCompare(b.name, 'ko', { numeric: true }); });
      g.candidates = candidatesFor(g.clues, tasks || []).map(function (t) { return t.key; });
    });
    // 한 폴더가 여러 묶음으로 나뉘었으면 화면에서 구분되게 이름 붙이기
    var perFolder = {};
    order.forEach(function (g) { perFolder[g.folder] = (perFolder[g.folder] || 0) + 1; });
    order.forEach(function (g) { g.split = perFolder[g.folder] > 1; });
    assign(order);
    return { groups: order, ignored: ignored };
  }

  /** 단서와 맞는 요청. 단서가 없는 항목은 거르지 않는다 */
  function candidatesFor(c, tasks) {
    if (!c.branch) return [];
    return tasks.filter(function (t) {
      return branchKey(t.branchFolder || t.branch) === c.branch &&
        (!c.purpose || t.purpose === c.purpose) &&
        (!c.country || t.country === c.country) &&
        (!c.event || t.eventKey === c.event) &&
        (c.round == null || t.round === c.round) &&
        (c.month == null || t.month == null || t.month === c.month) &&
        (!c.yymm || !t.yymm || t.yymm === c.yymm);
    });
  }

  var LABEL = { country: '국가', branch: '지점', purpose: '용도', event: '이벤트', round: '차수', month: '월', yymm: '연월' };

  /** 후보가 하나뿐이고, 폴더·파일 이름이 서로 맞고, 다른 묶음과 겹치지 않을 때만 자동으로 정한다 */
  function assign(groups) {
    var claim = {};
    groups.forEach(function (g) { if (g.candidates.length === 1) claim[g.candidates[0]] = (claim[g.candidates[0]] || 0) + 1; });
    groups.forEach(function (g) {
      g.key = null; g.reason = '';
      if (!g.clues.branch) g.reason = '지점을 찾지 못했습니다 (폴더·파일 이름)';
      else if (!g.candidates.length) g.reason = '맞는 남은 요청이 없습니다';
      else if (g.mismatch.length) g.reason = g.mismatch.map(function (k) { return LABEL[k]; }).join('·') + '이(가) 서로 다릅니다 (폴더·파일 이름' + (g.fromRow ? '·놓은 줄' : '') + ') — 확인 후 골라 주세요';
      else if (g.candidates.length > 1) g.reason = '맞는 요청이 ' + g.candidates.length + '건이라 직접 골라 주세요';
      else if (claim[g.candidates[0]] > 1) g.reason = '다른 묶음도 같은 요청과 맞습니다 — 직접 골라 주세요';
      else g.key = g.candidates[0];
    });
    return groups;
  }

  /** 한 요청에 두 묶음이 정해져 있으면 그 묶음들의 id (확인 표에서 막기) */
  function conflicts(groups) {
    var seen = {}, out = [];
    groups.forEach(function (g) { if (g.key) (seen[g.key] = seen[g.key] || []).push(g.id); });
    Object.keys(seen).forEach(function (k) { if (seen[k].length > 1) out = out.concat(seen[k]); });
    return out;
  }

  /** 확인 표에 보여줄 짧은 단서 요약: "영어 · 잠실 · 11월 1차 · 리사이징" */
  function describe(c) {
    var out = [];
    if (c.country) out.push(c.country);
    if (c.branch) out.push(c.branch);
    if (c.round) out.push((c.month ? c.month + '월 ' : '') + c.round + '차'); else if (c.month) out.push(c.month + '월');
    if (c.purpose) out.push(c.purpose);
    return out.join(' · ');
  }

  var api = { groupEntries: groupEntries, conflicts: conflicts, describe: describe, cluesOf: cluesOf,
    branchKey: branchKey, purposeOfName: purposeOfName, roundOfName: roundOfName, IMAGE: IMAGE };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BULK = api;
})(this);
