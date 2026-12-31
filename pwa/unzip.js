/**
 * unzip.js — ZIP 을 브라우저 안에서 풀기 (외부 라이브러리 없음, 화면 없는 순수 로직)
 *
 *   UNZIP.expand([{ file, path }]) → Promise<[{ file, path }]>
 *     목록 속 .zip 을 "ZIP이름/안쪽 경로" 파일들로 바꿔 끼운다. ZIP 이름은 바깥 폴더 이름처럼 짝짓기 단서가 된다 (bulk.js).
 *
 *  · 이미지(jpg·png)만 실제로 푼다. 다른 파일은 이름만 남겨 "이미지가 아닌 파일 N개 제외"에 세게 한다.
 *  · 한글 이름: UTF-8 표시가 있으면 UTF-8, 없으면 UTF-8로 읽어 보고 안 되면 CP949(윈도우 기본 압축). 맥의 풀어쓴 한글(NFD)은 합친다.
 *  · 크기와 CRC 를 확인해 깨진 이미지가 올라가지 않게 한다. 하나라도 이상하면 ZIP 전체를 거절.
 *
 * 브라우저에서는 window.UNZIP, Node 테스트에서는 require('../pwa/unzip.js').
 */
(function (root) {
  var ZIP = /\.zip$/i, IMAGE = /\.(jpe?g|png)$/i;
  var MAX_FILES = 5000, MAX_BYTES = 2 * 1024 * 1024 * 1024;

  var CRC = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
  })();

  function isZip(name) { return ZIP.test(name || ''); }
  function view(blob) { return blob.arrayBuffer().then(function (b) { return new DataView(b); }); }

  function decodeName(bytes, utf8Flag) {
    var s;
    if (utf8Flag) s = new TextDecoder('utf-8').decode(bytes);
    else {
      try { s = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
      catch (e) { s = new TextDecoder('euc-kr').decode(bytes); } // 웹 표준의 euc-kr = CP949
    }
    return s.normalize('NFC').replace(/\\/g, '/');
  }

  /** 끝부분에서 목차 위치를 찾고 → 목차를 읽어 [{ path, method, crc, csize, usize, offset }] */
  function readIndex(zip) {
    var tailStart = Math.max(0, zip.size - 65557);
    return view(zip.slice(tailStart)).then(function (v) {
      var p = v.byteLength - 22;
      while (p >= 0 && !(v.getUint32(p, true) === 0x06054b50 && p + 22 + v.getUint16(p + 20, true) <= v.byteLength)) p--;
      if (p < 0) throw new Error('ZIP 파일이 아니거나 손상됐습니다');
      var count = v.getUint16(p + 10, true), size = v.getUint32(p + 12, true), start = v.getUint32(p + 16, true);
      if (count === 0xFFFF || size === 0xFFFFFFFF || start === 0xFFFFFFFF) throw new Error('너무 큰 ZIP입니다. 나눠서 압축해 주세요');
      if (count > MAX_FILES) throw new Error('파일이 ' + MAX_FILES + '개를 넘습니다. 나눠서 압축해 주세요');
      if (start + size > zip.size) throw new Error('ZIP 파일이 손상됐습니다');
      return view(zip.slice(start, start + size)).then(function (d) {
        var out = [], q = 0;
        for (var i = 0; i < count; i++) {
          if (q + 46 > d.byteLength || d.getUint32(q, true) !== 0x02014b50) throw new Error('ZIP 파일이 손상됐습니다');
          var flags = d.getUint16(q + 8, true), nameLen = d.getUint16(q + 28, true);
          var next = q + 46 + nameLen + d.getUint16(q + 30, true) + d.getUint16(q + 32, true);
          if (next > d.byteLength) throw new Error('ZIP 파일이 손상됐습니다');
          out.push({
            path: decodeName(new Uint8Array(d.buffer, d.byteOffset + q + 46, nameLen), !!(flags & 0x800)),
            locked: !!(flags & 1), method: d.getUint16(q + 10, true), crc: d.getUint32(q + 16, true),
            csize: d.getUint32(q + 20, true), usize: d.getUint32(q + 24, true), offset: d.getUint32(q + 42, true)
          });
          q = next;
        }
        return out;
      });
    });
  }

  /** 파일 하나 풀기 → File. 목차에 적힌 크기를 넘으면 바로 멈춘다 */
  function extract(zip, en, name) {
    var bad = function () { return new Error('손상된 파일이 있습니다: ' + name); };
    if (en.locked) return Promise.reject(new Error('암호가 걸린 ZIP은 풀 수 없습니다'));
    if (en.method !== 0 && en.method !== 8) return Promise.reject(new Error('지원하지 않는 압축 방식입니다. 윈도우 기본 압축으로 다시 만들어 주세요'));
    return view(zip.slice(en.offset, en.offset + 30)).then(function (h) {
      if (h.byteLength < 30 || h.getUint32(0, true) !== 0x04034b50) throw bad();
      var at = en.offset + 30 + h.getUint16(26, true) + h.getUint16(28, true);
      var stream = zip.slice(at, at + en.csize).stream();
      if (en.method === 8) stream = stream.pipeThrough(new DecompressionStream('deflate-raw'));
      var reader = stream.getReader(), parts = [], size = 0, crc = 0xFFFFFFFF;
      return (function more() {
        return reader.read().then(function (r) {
          if (r.done) return;
          size += r.value.length;
          if (size > en.usize) { reader.cancel().catch(function () {}); throw bad(); }
          for (var i = 0; i < r.value.length; i++) crc = CRC[(crc ^ r.value[i]) & 255] ^ (crc >>> 8);
          parts.push(r.value);
          return more();
        }, function () { throw bad(); });
      })().then(function () {
        if (size !== en.usize || ((crc ^ 0xFFFFFFFF) >>> 0) !== en.crc) throw bad();
        return new File(parts, name, { type: /png$/i.test(name) ? 'image/png' : 'image/jpeg' });
      });
    });
  }

  /** ZIP 하나 → [{ file, path }] */
  function unzip(zip, prefix) {
    return readIndex(zip).then(function (index) {
      var total = index.reduce(function (a, en) { return a + (IMAGE.test(en.path) ? en.usize : 0); }, 0);
      if (total > MAX_BYTES) throw new Error('풀면 2GB가 넘습니다. 나눠서 압축해 주세요');
      var out = [], chain = Promise.resolve();
      index.forEach(function (en) {
        var segs = en.path.split('/').filter(Boolean), name = segs[segs.length - 1];
        // 폴더 항목, 맥·윈도우가 끼워 넣는 파일은 없는 셈 친다
        if (!name || /\/$/.test(en.path) || segs[0] === '__MACOSX' || /^(\._|\.DS_Store$|Thumbs\.db$|desktop\.ini$)/i.test(name)) return;
        var path = prefix + segs.join('/');
        if (!IMAGE.test(name)) { out.push({ file: { name: name }, path: path }); return; }
        var slot = { file: null, path: path };
        out.push(slot);
        // 하나씩 차례로 (한꺼번에 풀면 메모리를 많이 씀)
        chain = chain.then(function () { return extract(zip, en, name); }).then(function (f) { slot.file = f; });
      });
      return chain.then(function () { return out; });
    });
  }

  function expand(list) {
    var out = [], chain = Promise.resolve();
    list.forEach(function (x) {
      chain = chain.then(function () {
        if (!isZip(x.file.name)) { out.push(x); return; }
        return unzip(x.file, x.path.replace(ZIP, '') + '/').then(function (inner) { out = out.concat(inner); }, function (e) {
          throw new Error(x.file.name + ' — ' + e.message);
        });
      });
    });
    return chain.then(function () { return out; });
  }

  var api = { isZip: isZip, expand: expand };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.UNZIP = api;
})(this);
