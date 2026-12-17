// Served by plumbline watch: defines window.livePage for client.js, fed by the server's /events stream.
//   livePage.on(event, fn)   fn(data) for each value the server publishes as `event`, the latest one first
//   livePage.onStatus(fn)    fn('live' | 'reconnecting') when the connection changes
// The page reloads when it reconnects to a server with another version (a rebuild or other arguments), so it gets that
// server's HTML too. Plain ES2017 that browsers run as is; inlined by renderHtml({ live: true }).
// @ts-check
(function () {
  var source = new EventSource('/events');
  /** @type {unknown} */
  var version = null;
  /** @type {((status: 'live' | 'reconnecting') => void)[]} */
  var statusFns = [];
  /** @type {'live' | 'reconnecting'} */
  var status = 'reconnecting';
  /** @param {'live' | 'reconnecting'} s */
  function setStatus(s) { if (s !== status) { status = s; statusFns.forEach(function (fn) { fn(s); }); } }
  source.addEventListener('open', function () { setStatus('live'); });
  source.addEventListener('error', function () { setStatus('reconnecting'); });
  source.addEventListener('version', function (e) {
    var v = JSON.parse(e.data);
    if (version !== null && v !== version) location.reload();
    version = v;
  });
  window.livePage = {
    on: function (event, fn) { source.addEventListener(event, function (e) { fn(JSON.parse(e.data)); }); },
    onStatus: function (fn) { statusFns.push(fn); fn(status); }
  };
})();
