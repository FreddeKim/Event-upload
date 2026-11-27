/**
 * bridge-client.js — PWA 쪽 연결 다리 클라이언트
 *
 *   var bridge = await PopupBridge.connect('https://script.google.com/.../exec');
 *   var tasks = await bridge.call('apiGetTasks');
 *
 * 숨은 iframe 으로 웹앱URL?bridge=1 (Bridge.html) 을 띄우고, 그쪽이 보내는 MessageChannel 포트로 서버 함수를 부른다.
 * 지금 Index.html 의 call('apiXxx') 과 같은 모양이라, 본 화면을 옮길 때 call 만 이걸로 바꾸면 된다.
 */
var PopupBridge = (function () {
  var GOOGLE_ORIGIN = /^https:\/\/([a-z0-9-]+\.)*(googleusercontent\.com|google\.com)$/;

  function connect(execUrl, opts) {
    opts = opts || {};
    var timeout = opts.timeout || 20000;
    var allow = opts.allowOrigin || GOOGLE_ORIGIN; // 로컬 가짜 다리 시험 때만 바꿈

    return new Promise(function (resolve, reject) {
      var frame = document.createElement('iframe');
      frame.title = 'popup-bridge';
      frame.style.cssText = 'position:absolute;width:1px;height:1px;border:0;opacity:0;pointer-events:none;';
      frame.src = execUrl + (execUrl.indexOf('?') < 0 ? '?' : '&') + 'bridge=1';
      var started = Date.now();

      var timer = setTimeout(function () {
        window.removeEventListener('message', onMsg);
        var err = new Error('연결 다리가 ' + Math.round(timeout / 1000) + '초 안에 응답하지 않았습니다');
        err.code = 'TIMEOUT';
        err.frame = frame;
        reject(err);
      }, timeout);

      function onMsg(e) {
        var d = e.data;
        if (!d || d.type !== 'popup-bridge-ready' || !e.ports || !e.ports[0]) return;
        if (!allow.test(e.origin)) return; // 구글(또는 허용된 시험 주소)에서 온 다리만 인정
        clearTimeout(timer);
        window.removeEventListener('message', onMsg);

        var port = e.ports[0], seq = 0, pending = {};
        port.onmessage = function (ev) {
          var m = ev.data || {}, p = pending[m.id];
          if (!p) return;
          delete pending[m.id];
          if (m.ok) p.resolve(m.result); else p.reject(new Error(m.error));
        };
        resolve({
          version: d.version,
          origin: e.origin,
          ms: Date.now() - started,
          frame: frame,
          call: function (fn) {
            var args = Array.prototype.slice.call(arguments, 1);
            return new Promise(function (res, rej) {
              var id = ++seq;
              pending[id] = { resolve: res, reject: rej };
              port.postMessage({ id: id, fn: fn, args: args });
            });
          }
        });
      }

      window.addEventListener('message', onMsg);
      document.body.appendChild(frame);
    });
  }

  return { connect: connect };
})();
