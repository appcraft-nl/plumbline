// The matrix page's script: draws window.__DSM__ and, when window.livePage is there, follows its 'dsm' events.
// Each column depends on the rows marked in it: the top layer is the first row and column, so a clean layering has
// every mark below the diagonal, and a mark above it points upward.
// Plain ES2017 that browsers run as is; inlined by renderHtml(). Types: globals.d.ts, checked with page/tsconfig.json.
// @ts-check
/** @import { DsmCell } from '@plumbline/core' */
(function () {
  var dsm = window.__DSM__;
  /** @param {string} id */
  var $ = function (id) { return /** @type {HTMLElement} */ (document.getElementById(id)); };
  var filterInput = /** @type {HTMLInputElement} */ ($('filter'));
  var weightsInput = /** @type {HTMLInputElement} */ ($('showWeights'));
  /** @param {unknown} s */
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); };
  /** @type {{ row: number, col: number } | null} */
  var selected = null;
  /** @type {'live' | 'reconnecting' | null} set while a plumbline watch server feeds the page */
  var liveStatus = null;

  /** @param {number} r @param {number} c */
  function cellKey(r, c) { return r + ':' + c; }
  // Where a dependency is drawn: in the row of the module depended on, the column of the one that depends.
  /** @param {DsmCell} c */
  function keyOf(c) { return cellKey(c.to, c.from); }

  function render() {
    var mods = dsm.modules;
    /** @type {Record<string, DsmCell>} */
    var byKey = {};
    var max = 1;
    dsm.cells.forEach(function (c) { byKey[keyOf(c)] = c; if (c.weight > max) max = c.weight; });
    var filter = filterInput.value.trim().toLowerCase();
    var visible = mods.map(function (m, i) { return !filter || m.name.toLowerCase().indexOf(filter) !== -1 ? i : -1; }).filter(function (i) { return i !== -1; });
    var weights = weightsInput.checked;

    var s = dsm.stats;
    $('stats').innerHTML =
      stat(s.modules, 'modules') + stat(s.files, 'files') + stat(s.dependencies, 'imports') +
      stat(dsm.cycles.length, 'cycles', dsm.cycles.length ? 'warn' : '') +
      stat(s.errors, 'errors', s.errors ? 'err' : '') + stat(s.warnings, 'warnings', s.warnings ? 'warn' : '') +
      (liveStatus ? '<div class="stat live' + (liveStatus === 'live' ? '' : ' warn') + '"><b>&#9679;</b><span>' + liveStatus + '</span></div>' : '');

    // Modules in a cycle: the cells between them and their row names get a cycle mark, whatever colour the cell has.
    /** @type {Record<string, boolean>} */
    var inCycle = {};
    dsm.cycles.forEach(function (c) { c.forEach(function (name) { inCycle[name] = true; }); });
    /** @param {string} name */
    var cyc = function (name) { return inCycle[name] ? ' <span class="cyc-mark" title="In a dependency cycle">&#8635;</span>' : ''; };

    var h = '<thead><tr><th class="name">Module</th><th class="idx">#</th>';
    visible.forEach(function (j) {
      h += '<th class="col" title="' + esc(mods[j].name) + '" data-col="' + j + '"><span class="vname">' + esc(mods[j].name) + '</span>' + (j + 1) + '</th>';
    });
    h += '</tr></thead><tbody>';
    visible.forEach(function (i) {
      var m = mods[i];
      h += '<tr data-row="' + i + '"><th class="name" title="' + esc(m.name + ' (' + m.files + ' files' + (m.layer ? ', layer ' + m.layer : '') + ')') + '">' + esc(m.name) + cyc(m.name) + '</th><th class="idx">' + (i + 1) + '</th>';
      visible.forEach(function (j) {
        if (i === j) { h += '<td class="diag"></td>'; return; }
        var c = byKey[cellKey(i, j)];
        if (!c) { h += '<td data-col="' + j + '"></td>'; return; }
        var cls = 'dep' + (c.violation === 'error' ? ' err' : c.violation === 'warn' ? ' warn' : '') + (j > i ? ' up' : '') + (c.cyclic ? ' cyc' : '');
        var alpha = 0.35 + 0.65 * Math.log(1 + c.weight) / Math.log(1 + max);
        h += '<td class="' + cls + '" data-row="' + i + '" data-col="' + j + '" style="background:color-mix(in srgb, var(--dep) ' + Math.round(alpha * 100) + '%, transparent)" title="' +
          esc(mods[j].name + ' → ' + m.name + ': ' + c.weight + ' import' + (c.weight === 1 ? '' : 's') + (c.cyclic ? ', part of a dependency cycle' : '')) + '">' + (weights ? c.weight : '') + '</td>';
      });
      h += '</tr>';
    });
    $('matrix').innerHTML = h + '</tbody>';
    var nameCol = document.querySelector('#matrix th.name');
    if (nameCol) $('matrix').style.setProperty('--namew', nameCol.getBoundingClientRect().width + 'px');

    var vl = '';
    dsm.violations.forEach(function (v, k) {
      vl += '<li data-v="' + k + '"><span class="tag ' + v.severity + '">' + (v.severity === 'error' ? 'error' : 'warn') + '</span>' + esc(v.message) + '</li>';
    });
    $('violations').innerHTML = vl || '<li class="muted">None. The architecture holds.</li>';
    if (selected) showCell(selected.row, selected.col);
  }

  /** @param {number} value @param {string} label @param {string} [cls] */
  function stat(value, label, cls) { return '<div class="stat ' + (cls || '') + '"><b>' + value + '</b><span>' + label + '</span></div>'; }

  /** @param {DsmCell['edges']} edges [fromFile, toFile, line] */
  function edgeList(edges) {
    return '<ul class="edges">' + edges.map(function (e) {
      return '<li>' + esc(e[0]) + ':' + e[2] + ' <span class="arrow">→</span> ' + esc(e[1]) + '</li>';
    }).join('') + '</ul>';
  }

  /** @param {number} r @param {number} c */
  function showCell(r, c) {
    var cell = dsm.cells.find(function (x) { return keyOf(x) === cellKey(r, c); });
    if (!cell) return;
    selected = { row: r, col: c };
    document.querySelectorAll('td.sel').forEach(function (el) { el.classList.remove('sel'); });
    var td = document.querySelector('td[data-row="' + r + '"][data-col="' + c + '"]');
    if (td) td.classList.add('sel');
    var from = dsm.modules[c].name, to = dsm.modules[r].name;
    var vs = dsm.violations.filter(function (v) { return v.kind !== 'cycle' && v.from === from && v.to === to; });
    var h = '<h2>Details</h2><p><b>' + esc(from) + '</b> depends on <b>' + esc(to) + '</b> through ' + cell.weight + ' import' + (cell.weight === 1 ? '' : 's') + '.</p>';
    if (cell.cyclic) h += '<p><span class="tag warn">cycle</span>These modules depend on each other.</p>';
    if (c > r) h += '<p class="muted">This dependency sits above the diagonal: it points upward, against the overall direction.</p>';
    vs.forEach(function (v) { h += '<p><span class="tag ' + v.severity + '">' + v.severity + '</span>' + esc(v.message) + (v.reason ? '<br><span class="reason">' + esc(v.reason) + '</span>' : '') + '</p>'; });
    $('detail').innerHTML = h + edgeList(cell.edges);
  }

  /** @param {number} k */
  function showViolation(k) {
    var v = dsm.violations[k];
    /** @type {Record<string, number>} */
    var idx = {};
    dsm.modules.forEach(function (m, i) { idx[m.name] = i; });
    if (v.kind !== 'cycle') { showCell(idx[v.to], idx[v.from]); return; }
    selected = null;
    $('detail').innerHTML = '<h2>Details</h2><p><span class="tag ' + v.severity + '">cycle</span>' + esc(v.message) + '</p>' +
      edgeList(v.edges.map(function (e) { return /** @type {[string, string, number]} */ ([e.from, e.to, e.line]); }));
  }

  /** @param {Event} e @param {string} selector */
  var closest = function (e, selector) { return /** @type {HTMLElement | null} */ (/** @type {Element} */ (e.target).closest(selector)); };
  $('matrix').addEventListener('mouseover', function (e) {
    var td = closest(e, 'td,th'); if (!td) return;
    document.querySelectorAll('.hl,.hlc').forEach(function (el) { el.classList.remove('hl', 'hlc'); });
    var tr = td.closest('tr'); if (tr && tr.dataset.row) tr.classList.add('hl');
    var col = td.dataset.col;
    if (col !== undefined) document.querySelectorAll('[data-col="' + col + '"]').forEach(function (el) { el.classList.add('hlc'); });
  });
  $('matrix').addEventListener('click', function (e) {
    var td = closest(e, 'td.dep'); if (td) showCell(Number(td.dataset.row), Number(td.dataset.col));
  });
  $('violations').addEventListener('click', function (e) {
    var li = closest(e, 'li[data-v]'); if (li) showViolation(Number(li.dataset.v));
  });
  filterInput.addEventListener('input', render);
  weightsInput.addEventListener('change', render);
  render();

  // Served by plumbline watch: window.livePage (live.js) pushes every re-analysis.
  if (window.livePage) {
    window.livePage.onStatus(function (s) { liveStatus = s; render(); });
    window.livePage.on('dsm', function (next) { dsm = next; render(); });
  }
})();
