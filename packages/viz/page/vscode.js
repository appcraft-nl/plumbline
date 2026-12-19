// In a VS Code webview (the Plumbline extension): defines window.livePage for client.js over the webview's messages.
//   livePage.on(event, fn)   fn(data) for each { event, data } message the extension posts
//   livePage.onStatus(fn)    fn('live'): the extension is always there
//   livePage.requestUses(c)  asks the extension to count uses (references, from language servers) for cells c
//   livePage.storage         the webview's state (getState/setState), which VS Code keeps when the panel is hidden,
//                            moved or restored after a restart; localStorage in a webview is not kept reliably
// Posts { type: 'ready' } once client.js is listening; the extension answers with the latest matrix. The state also
// holds the project root, so the extension knows which project a restored panel shows. Script errors and anything the
// Content Security Policy blocks are posted as { type: 'error', message }, since a webview's console is out of sight.
// A file's open button posts { type: 'open', path, line? }: the extension opens it in the editor, at the import's line.
// Plain ES2017; inlined by renderHtml({ host: 'vscode', nonce }).
// @ts-check
(function () {
  const vscode = acquireVsCodeApi();
  /** @param {string} message */
  function report(message) { vscode.postMessage({ type: 'error', message: message }); }
  window.addEventListener('error', function (e) { report(e.message || String(e.error)); });
  document.addEventListener('securitypolicyviolation', function (e) {
    report('Content Security Policy blocked ' + (e.blockedURI || 'inline code') + ' (' + e.effectiveDirective + ')');
  });
  /** @type {Record<string, ((data: any) => void)[]>} */
  const listeners = {};
  window.addEventListener('message', function (e) {
    const message = e.data;
    if (!message || typeof message.event !== 'string') return;
    (listeners[message.event] || []).forEach(function (fn) { fn(message.data); });
  });
  /** @returns {Record<string, unknown>} */
  function state() {
    const s = vscode.getState();
    return s && typeof s === 'object' ? /** @type {Record<string, unknown>} */ (s) : {};
  }
  /** @param {string} key @param {unknown} value */
  function save(key, value) {
    /** @type {Record<string, unknown>} */
    const next = Object.assign({}, state());
    next[key] = value;
    vscode.setState(next);
  }
  save('root', window.__DSM__.root);
  document.addEventListener('click', function (e) {
    const button = e.target instanceof Element ? e.target.closest('button[data-open-file]') : null;
    if (!(button instanceof HTMLButtonElement)) return;
    const line = Number(button.dataset.line);
    vscode.postMessage({ type: 'open', path: decodeURIComponent(button.dataset.openFile || ''), line: line > 0 ? line : undefined });
  });
  window.livePage = {
    on: function (event, fn) { (listeners[event] = listeners[event] || []).push(fn); },
    onStatus: function (fn) { fn('live'); },
    requestUses: function (cells, fresh) { vscode.postMessage({ type: 'uses', cells: cells, fresh: fresh }); },
    storage: {
      get: function (key) { const value = state()[key]; return typeof value === 'string' ? value : null; },
      set: save,
    },
  };
  // The reply comes through the event loop, after client.js (the next script) has registered its listeners.
  vscode.postMessage({ type: 'ready' });
})();
