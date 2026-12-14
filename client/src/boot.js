// @ts-nocheck  (deliberately plain old-style JS: it must parse everywhere)
// Shows problems on the page itself, for browsers without a console (phones,
// in-app web views): load it with a plain <script> before the game's module.
// Written in old-style JS so that it still runs where the game's own code
// cannot even be parsed (and can then say so).
(function () {
  var box = null, list = null, count = 0;

  function el(tag, css, text) {
    var e = document.createElement(tag);
    e.style.cssText = css;
    if (text) e.textContent = text;
    return e;
  }

  function show(title, detail) {
    if (count >= 6) return;
    count++;
    if (!box) {
      box = el('div', 'position:fixed;left:8px;right:8px;top:8px;z-index:99999;max-height:70%;overflow:auto;' +
        'background:rgba(20,10,14,.94);color:#ffe3e3;border:1px solid #ff6b6b;border-radius:8px;padding:10px 12px;' +
        'font:13px/1.4 ui-monospace,Menlo,monospace;white-space:pre-wrap;word-break:break-word;-webkit-user-select:text;user-select:text');
      var close = el('button', 'float:right;background:#ff6b6b;color:#000;border:0;border-radius:4px;padding:2px 8px;font:inherit', 'close');
      close.onclick = function () { box.style.display = 'none'; };
      box.appendChild(close);
      box.appendChild(el('div', 'font-weight:bold;margin-bottom:4px', 'The game hit a problem'));
      list = el('div', '');
      box.appendChild(list);
      box.appendChild(el('div', 'opacity:.6;margin-top:8px', navigator.userAgent));
      (document.body || document.documentElement).appendChild(box);
    }
    list.appendChild(el('div', 'margin-top:6px', title + (detail ? '\n' + detail : '')));
  }

  function describe(err) {
    if (!err) return '';
    var s = String(err.message || err);
    if (err.stack && err.stack.indexOf(s) < 0) s += '\n' + err.stack;
    else if (err.stack) s = err.stack;
    return s.split('\n').slice(0, 8).join('\n');
  }

  /** Report an error (the app loop calls this for errors inside a frame). */
  window.slopReport = function (err, where) { show(where || 'Error', describe(err)); };

  window.addEventListener('error', function (e) {
    var where = e.filename ? e.filename.replace(/^.*\/games\//, '') + ':' + e.lineno : '';
    show(e.message || 'Script error', (where ? where + '\n' : '') + describe(e.error));
  });
  window.addEventListener('unhandledrejection', function (e) { show('Unhandled error', describe(e.reason)); });

  // What the library needs, checked up front so the message is readable.
  var missing = [];
  if (typeof WebGL2RenderingContext === 'undefined') missing.push('WebGL 2');
  if (typeof WebSocket === 'undefined') missing.push('WebSockets');
  if (!('noModule' in document.createElement('script'))) missing.push('JavaScript modules');
  if (missing.length) {
    show('This browser is missing ' + missing.join(', ') + '.',
      'Try an up-to-date Safari, Chrome or Firefox (iPhone: iOS 15 or newer), or open the page in the browser itself rather than inside another app.');
  }

  // The App sets window.__slopStarted on its first frame.
  setTimeout(function () {
    if (!window.__slopStarted && !count) {
      show('The game did not start.', 'Its code may need a newer browser (iPhone: iOS 15 or newer), or it is still downloading on a slow connection.');
    }
  }, 15000);
})();
