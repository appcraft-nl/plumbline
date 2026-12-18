// Served by plumbline watch: defines window.livePage for client.js, fed by the server's /events stream.
//   livePage.on(event, fn)   fn(data) for each value the server publishes as `event`, the latest one first
//   livePage.onStatus(fn)    fn('live' | 'reconnecting') when the connection changes
// The page reloads when it reconnects to a server with another version (a rebuild or other arguments), so it gets that
// server's HTML too. Plain ES2017 that browsers run as is; inlined by renderHtml({ live: true }).
// @ts-check
(function () {
  const source = new EventSource('/events');
  /** @type {string | null} */
  let version = null;
  /** @type {((status: 'live' | 'reconnecting') => void)[]} */
  const statusFns = [];
  /** @type {'live' | 'reconnecting'} */
  let status = 'reconnecting';
  /** @param {'live' | 'reconnecting'} s */
  function setStatus(s) { if (s !== status) { status = s; statusFns.forEach(function (fn) { fn(s); }); } }
  source.addEventListener('open', function () { setStatus('live'); });
  source.addEventListener('error', function () { setStatus('reconnecting'); });
  source.addEventListener('version', function (e) {
    const v = JSON.parse(e.data);
    if (typeof v !== 'string') return;
    if (version !== null && v !== version) location.reload();
    version = v;
  });
  const openStatus = /** @type {HTMLElement} */ (document.getElementById('file-open-status'));
  document.addEventListener('click', async function (e) {
    if (!(e.target instanceof Element)) return;
    const button = e.target.closest('button[data-open-file]');
    if (!(button instanceof HTMLButtonElement)) return;
    openStatus.hidden = true;
    try {
      const response = await fetch('/open-file?path=' + button.dataset.openFile, { method: 'POST' });
      if (response.ok) return;
      openStatus.textContent = response.status === 404 ? 'This file is no longer available.' : 'The default application could not open this file.';
    } catch {
      openStatus.textContent = 'Could not reach the live matrix server.';
    }
    openStatus.hidden = false;
  });
  window.livePage = {
    on: function (event, fn) { source.addEventListener(event, function (e) { fn(JSON.parse(e.data)); }); },
    onStatus: function (fn) { statusFns.push(fn); fn(status); }
  };
})();
