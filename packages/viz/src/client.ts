// Runs in the browser. Kept as plain ES2017 so the report works without a build step.
export const CLIENT_SCRIPT = String.raw`
(function () {
  var dsm = window.__DSM__;
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); };
  var selected = null;

  function cellKey(r, c) { return r + ':' + c; }

  function render() {
    var mods = dsm.modules, n = mods.length;
    var byKey = {};
    var max = 1;
    dsm.cells.forEach(function (c) { byKey[cellKey(c.row, c.col)] = c; if (c.weight > max) max = c.weight; });
    var filter = $('filter').value.trim().toLowerCase();
    var visible = mods.map(function (m, i) { return !filter || m.name.toLowerCase().indexOf(filter) !== -1 ? i : -1; }).filter(function (i) { return i !== -1; });
    var weights = $('showWeights').checked;

    var s = dsm.stats;
    $('stats').innerHTML =
      stat(s.modules, 'modules') + stat(s.files, 'files') + stat(s.dependencies, 'imports') +
      stat(dsm.cycles.length, 'cycles', dsm.cycles.length ? 'warn' : '') +
      stat(s.errors, 'errors', s.errors ? 'err' : '') + stat(s.warnings, 'warnings', s.warnings ? 'warn' : '') +
      (window.__LIVE__ ? '<div class="stat live"><b>&#9679;</b><span>live</span></div>' : '');

    var h = '<thead><tr><th class="name">Module</th><th class="idx">#</th>';
    visible.forEach(function (j) { h += '<th title="' + esc(mods[j].name) + '" data-col="' + j + '">' + (j + 1) + '</th>'; });
    h += '</tr></thead><tbody>';
    visible.forEach(function (i) {
      var m = mods[i];
      h += '<tr data-row="' + i + '"><th class="name" title="' + esc(m.name + ' (' + m.files + ' files' + (m.layer ? ', layer ' + m.layer : '') + ')') + '">' + esc(m.name) + '</th><th class="idx">' + (i + 1) + '</th>';
      visible.forEach(function (j) {
        if (i === j) { h += '<td class="diag"></td>'; return; }
        var c = byKey[cellKey(i, j)];
        if (!c) { h += '<td data-col="' + j + '"></td>'; return; }
        var cls = 'dep' + (c.violation === 'error' ? ' err' : c.violation === 'warn' ? ' warn' : '') + (j < i ? ' below' : '');
        var alpha = 0.35 + 0.65 * Math.log(1 + c.weight) / Math.log(1 + max);
        h += '<td class="' + cls + '" data-row="' + i + '" data-col="' + j + '" style="background:color-mix(in srgb, var(--dep) ' + Math.round(alpha * 100) + '%, transparent)" title="' +
          esc(m.name + ' → ' + mods[j].name + ': ' + c.weight + ' import' + (c.weight === 1 ? '' : 's')) + '">' + (weights ? c.weight : '') + '</td>';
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

  function stat(value, label, cls) { return '<div class="stat ' + (cls || '') + '"><b>' + value + '</b><span>' + label + '</span></div>'; }

  function edgeList(edges) {
    return '<ul class="edges">' + edges.map(function (e) {
      return '<li>' + esc(e[0]) + ':' + e[2] + ' <span class="arrow">→</span> ' + esc(e[1]) + '</li>';
    }).join('') + '</ul>';
  }

  function showCell(r, c) {
    var cell = dsm.cells.find(function (x) { return x.row === r && x.col === c; });
    if (!cell) return;
    selected = { row: r, col: c };
    document.querySelectorAll('td.sel').forEach(function (el) { el.classList.remove('sel'); });
    var td = document.querySelector('td[data-row="' + r + '"][data-col="' + c + '"]');
    if (td) td.classList.add('sel');
    var from = dsm.modules[r].name, to = dsm.modules[c].name;
    var vs = dsm.violations.filter(function (v) { return v.kind !== 'cycle' && v.from === from && v.to === to; });
    var h = '<h2>Details</h2><p><b>' + esc(from) + '</b> depends on <b>' + esc(to) + '</b> through ' + cell.weight + ' import' + (cell.weight === 1 ? '' : 's') + '.</p>';
    if (cell.cyclic) h += '<p><span class="tag warn">cycle</span>These modules depend on each other.</p>';
    if (c < r) h += '<p class="muted">This dependency points left of the diagonal, against the overall direction.</p>';
    vs.forEach(function (v) { h += '<p><span class="tag ' + v.severity + '">' + v.severity + '</span>' + esc(v.message) + (v.reason ? '<br><span class="reason">' + esc(v.reason) + '</span>' : '') + '</p>'; });
    $('detail').innerHTML = h + edgeList(cell.edges);
  }

  function showViolation(k) {
    var v = dsm.violations[k];
    var idx = {}; dsm.modules.forEach(function (m, i) { idx[m.name] = i; });
    if (v.kind !== 'cycle') { showCell(idx[v.from], idx[v.to]); return; }
    selected = null;
    $('detail').innerHTML = '<h2>Details</h2><p><span class="tag ' + v.severity + '">cycle</span>' + esc(v.message) + '</p>' +
      edgeList(v.edges.map(function (e) { return [e.from, e.to, e.line]; }));
  }

  $('matrix').addEventListener('mouseover', function (e) {
    var td = e.target.closest('td,th'); if (!td) return;
    document.querySelectorAll('.hl,.hlc').forEach(function (el) { el.classList.remove('hl', 'hlc'); });
    var tr = td.closest('tr'); if (tr && tr.dataset.row) tr.classList.add('hl');
    var col = td.dataset.col;
    if (col !== undefined) document.querySelectorAll('[data-col="' + col + '"]').forEach(function (el) { el.classList.add('hlc'); });
  });
  $('matrix').addEventListener('click', function (e) {
    var td = e.target.closest('td.dep'); if (td) showCell(+td.dataset.row, +td.dataset.col);
  });
  $('violations').addEventListener('click', function (e) {
    var li = e.target.closest('li[data-v]'); if (li) showViolation(+li.dataset.v);
  });
  $('filter').addEventListener('input', render);
  $('showWeights').addEventListener('change', render);
  render();

  if (window.__LIVE__) {
    var last = dsm.generatedAt;
    setInterval(function () {
      fetch(window.__LIVE__, { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (next) {
        if (next.generatedAt !== last) { last = next.generatedAt; dsm = next; render(); }
      }).catch(function () {});
    }, 1000);
  }
})();
`;
