/**
 * bulk.js — 폴더째 올리기: 끌어다 놓은 로컬 폴더를 협업 시트 요청과 짝짓기 (화면 없는 순수 로직)
 *
 * 로컬 구조는 보통  [국가 폴더 /] 지점 / 인쇄용·리사이징 / images / 그림.jpg
 * 경로의 폴더 이름에서 지점 · 용도(인쇄/리사이징) · 국가 · 이벤트 단서를 찾아 남은 요청 중 맞는 것을 고른다.
 * 하나로 정해지지 않으면 자동으로 고르지 않고 "직접 선택"으로 남긴다 (엉뚱한 요청에 올리는 사고 방지).
 *
 * 브라우저에서는 window.BULK, Node 테스트에서는 require('../pwa/bulk.js').
 */
(function (root) {
  var IMAGE = /\.(jpe?g|png)$/i;
  var COUNTRY_WORDS = { '일본': '일본', 'jp': '일본', 'japan': '일본', '중국': '중국', 'cn': '중국', 'china': '중국',
    '태국': '태국', 'th': '태국', 'thai': '태국', '대만': '대만', 'tw': '대만', 'taiwan': '대만', '영어': '영어', '글로벌': '영어', 'en': '영어', 'global': '영어' };
  // 폴더 이름 속 이벤트 단서 → 요청의 eventKey
  var EVENT_WORDS = [[/팝업/, 'popup'], [/평일/, 'weekday'], [/첫\s*방문/, 'firstVisit'], [/오픈/, 'open'], [/월\s*이벤트/, 'monthly']];

  function norm(s) { return String(s || '').replace(/\s+/g, '').toLowerCase(); }
  /** "24. 닥터에버스 광주상무" · "광주상무점" → "광주상무" (Core.branchFolderName 과 같은 규칙 + 끝의 "점") */
  function branchKey(s) {
    return norm(String(s || '').replace(/^\s*\d+\s*[._-]\s*/, '').replace(/^\s*(닥터에버스|dr\.?\s*evers)\s*/i, '')).replace(/점$/, '');
  }
  /**
   * 폴더 이름 속 지점: 정확히 같으면 그것, 아니면 이름 안에 들어 있는 지점 중 가장 긴 것
   * ("일본 광주상무점 (최종)" → 광주상무). 용도 폴더("인쇄용")처럼 지점이 아닌 이름은 null
   */
  function branchIn(s, branchSet) {
    var exact = branchKey(s);
    if (branchSet[exact]) return exact;
    var text = norm(s), best = null;
    Object.keys(branchSet).forEach(function (b) { if (b.length >= 2 && text.indexOf(b) >= 0 && (!best || b.length > best.length)) best = b; });
    return best;
  }
  function purposeOfName(s) {
    if (/인쇄/.test(s)) return '인쇄용';
    if (/리사이[징즈]|resiz/i.test(s)) return '리사이징';
    return null;
  }
  /** "중국", "중국_수정", "2612 중국 팝업" → 중국. 영문 약어(cn, jp …)는 따로 떨어진 단어일 때만 */
  function countryOfName(s) {
    var text = String(s || '');
    var ko = /(일본|중국|태국|대만|영어|글로벌)/.exec(text);
    if (ko) return COUNTRY_WORDS[ko[1]];
    var tokens = text.toLowerCase().split(/[^a-z]+/);
    for (var i = 0; i < tokens.length; i++) if (COUNTRY_WORDS[tokens[i]]) return COUNTRY_WORDS[tokens[i]];
    return null;
  }
  function eventOfName(s) {
    for (var i = 0; i < EVENT_WORDS.length; i++) if (EVENT_WORDS[i][0].test(s)) return EVENT_WORDS[i][1];
    return null;
  }

  /**
   * 파일 목록 → 묶음 목록.
   *  entries: [{ file, path }]  path = 놓은 폴더부터의 상대 경로 "중국/잠실/인쇄용/images/a.jpg"
   *  tasks  : 남은 요청 (country, branch, branchFolder, purpose, eventKey, key …)
   * 반환: { groups: [...], ignored: 이미지가 아닌 파일 수 }
   *  group: { id, folder(표시용 경로), branch, purpose, country, event, files: [file], dupes: [이름],
   *           candidates: [task key], key: 정해진 요청 key 또는 null, reason: 못 정한 이유 }
   */
  function groupEntries(entries, tasks) {
    var branchSet = {};
    (tasks || []).forEach(function (t) { var b = branchKey(t.branchFolder || t.branch); if (b) branchSet[b] = true; });

    var byId = {}, order = [], ignored = 0;
    entries.forEach(function (en) {
      var name = en.file && en.file.name || '';
      if (!IMAGE.test(name)) { ignored++; return; }
      var segs = String(en.path || name).split(/[\\/]/).filter(Boolean);
      segs.pop(); // 파일 이름
      var info = { branch: null, branchAt: -1, purpose: null, purposeAt: -1, country: null, event: null };
      segs.forEach(function (s, i) {
        var b = branchIn(s, branchSet);
        if (b) { info.branch = b; info.branchAt = i; info.branchName = s; } // 가장 안쪽 일치
        var p = purposeOfName(s);
        if (p) { info.purpose = p; info.purposeAt = i; }
        var c = countryOfName(s);
        if (c) info.country = c;
        var e = eventOfName(s);
        if (e) info.event = e;
      });
      // 묶음 기준 = 지점 폴더(+ 그 아래 용도 폴더)까지의 경로. 지점을 못 찾으면 이미지가 들어 있는 폴더 단위
      var cut = Math.max(info.branchAt, info.purposeAt);
      var base = cut >= 0 ? segs.slice(0, cut + 1) : segs;
      var id = base.join('/') || '(놓은 파일)';
      var g = byId[id];
      if (!g) {
        g = byId[id] = { id: id, folder: id, branch: info.branch, branchName: info.branchName || null, purpose: info.purpose,
          country: info.country, event: info.event, files: [], dupes: [], _seen: {} };
        order.push(g);
      }
      if (g._seen[name]) { g.dupes.push(name); return; }   // 같은 이름은 한 폴더에 하나만 (images 아래 하위 폴더 중복 등)
      g._seen[name] = true;
      g.files.push(en.file);
    });

    order.forEach(function (g) {
      delete g._seen;
      g.files.sort(function (a, b) { return a.name.localeCompare(b.name, 'ko', { numeric: true }); });
      g.candidates = candidatesFor(g, tasks || []).map(function (t) { return t.key; });
    });
    assign(order);
    return { groups: order, ignored: ignored };
  }

  /** 단서와 맞는 요청. 단서가 없는 항목(국가·이벤트를 폴더에 안 적음)은 거르지 않는다 */
  function candidatesFor(g, tasks) {
    if (!g.branch) return [];
    return tasks.filter(function (t) {
      return branchKey(t.branchFolder || t.branch) === g.branch &&
        (!g.purpose || t.purpose === g.purpose) &&
        (!g.country || t.country === g.country) &&
        (!g.event || t.eventKey === g.event);
    });
  }

  /** 후보가 하나뿐이고 다른 묶음과 겹치지 않을 때만 자동으로 정한다 */
  function assign(groups) {
    var claim = {};
    groups.forEach(function (g) { if (g.candidates.length === 1) claim[g.candidates[0]] = (claim[g.candidates[0]] || 0) + 1; });
    groups.forEach(function (g) {
      g.key = null; g.reason = '';
      if (!g.branch) g.reason = '지점 폴더를 찾지 못했습니다';
      else if (!g.candidates.length) g.reason = '맞는 남은 요청이 없습니다';
      else if (g.candidates.length > 1) g.reason = '맞는 요청이 ' + g.candidates.length + '건이라 직접 골라 주세요';
      else if (claim[g.candidates[0]] > 1) g.reason = '다른 폴더도 같은 요청과 맞습니다 — 직접 골라 주세요';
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

  var api = { groupEntries: groupEntries, conflicts: conflicts, branchKey: branchKey, purposeOfName: purposeOfName, IMAGE: IMAGE };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BULK = api;
})(this);
