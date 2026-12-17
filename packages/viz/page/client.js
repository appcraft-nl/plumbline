// The matrix page draws sibling dependencies from window.__DSM__ and follows live updates when present.
// @ts-check
/** @import { DsmCell, DsmNode, Violation } from '@plumbline/core' */
/** @typedef {{ node: DsmNode, depth: number, parent: string, open: boolean }} VisibleNode */
(function () {
  var dsm = window.__DSM__;
  /** @param {string} id */
  var $ = function (id) { return /** @type {HTMLElement} */ (document.getElementById(id)); };
  var matrix = $('matrix');
  var filterInput = /** @type {HTMLInputElement} */ ($('filter'));
  var weightsInput = /** @type {HTMLInputElement} */ ($('showWeights'));
  /** @param {unknown} s */
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); };
  /** @type {{ from: string, to: string } | null} */
  var selected = null;
  /** @type {'live' | 'reconnecting' | null} */
  var liveStatus = null;
  var storageKey = 'plumbline:folders:' + dsm.root;
  var expanded = readExpansion();
  /** @type {VisibleNode[]} */
  var visible = [];
  /** @type {Map<string, DsmNode>} */
  var nodes = new Map();
  /** @type {Map<string, DsmCell>} */
  var cells = new Map();

  function readExpansion() {
    /** @type {Map<string, boolean>} */
    var choices = new Map();
    try {
      var saved = JSON.parse(localStorage.getItem(storageKey) || '[]');
      if (Array.isArray(saved)) saved.forEach(function (item) {
        if (Array.isArray(item) && typeof item[0] === 'string' && typeof item[1] === 'boolean') choices.set(item[0], item[1]);
      });
    } catch { /* Storage may be unavailable in standalone reports. */ }
    return choices;
  }

  /** @param {string} from @param {string} to */
  function cellKey(from, to) { return JSON.stringify([from, to]); }

  /** @param {DsmNode} node */
  function label(node) { return node.path.slice(node.path.lastIndexOf('/') + 1); }

  /** @param {string} path @param {string} name @param {string} [cls] */
  function fileLabel(path, name, cls) {
    var attr = cls ? ' class="' + cls + '"' : '';
    if (!window.livePage) return '<span' + attr + '>' + esc(name) + '</span>';
    return '<button type="button"' + attr + ' data-open-file="' + esc(encodeURIComponent(path)) +
      '" title="Open ' + esc(path) + '" aria-label="Open ' + esc(name) + '">' + esc(name) + '</button>';
  }

  function indexData() {
    nodes.clear();
    /** @param {DsmNode[]} group */
    function visit(group) {
      group.forEach(function (node) { nodes.set(node.path, node); visit(node.children); });
    }
    visit(dsm.nodes);
    cells = new Map(dsm.cells.map(function (cell) { return [cellKey(cell.from, cell.to), cell]; }));
  }

  function visibleNodes() {
    var filter = filterInput.value.trim().toLowerCase();
    var matches = new Set();
    if (filter) nodes.forEach(function (node) {
      if (!node.path.toLowerCase().includes(filter)) return;
      var path = node.path;
      while (path) {
        matches.add(path);
        path = path.slice(0, Math.max(0, path.lastIndexOf('/')));
      }
    });
    /** @type {VisibleNode[]} */
    var result = [];
    /** @param {DsmNode[]} group @param {string} parent @param {number} depth @param {boolean} openByDefault */
    function visit(group, parent, depth, openByDefault) {
      group.forEach(function (node) {
        if (filter && !matches.has(node.path)) return;
        var open = node.kind === 'folder' && (filter
          ? node.children.some(function (child) { return matches.has(child.path); })
          : (expanded.get(node.path) ?? openByDefault));
        result.push({ node: node, depth: depth, parent: parent, open: open });
        if (open) visit(node.children, node.path, depth + 1, node.children.length === 1);
      });
    }
    visit(dsm.nodes, '', 0, true);
    return result;
  }

  /** @param {number} index */
  function toggle(index) {
    var entry = visible[index];
    /** @type {DsmNode | null} */
    var node = entry.node;
    var path = node.path;
    if (filterInput.value.trim()) filterInput.value = '';
    do {
      expanded.set(node.path, !entry.open);
      node = node.children.length === 1 && node.children[0].kind === 'folder' ? node.children[0] : null;
    } while (node);
    try { localStorage.setItem(storageKey, JSON.stringify(Array.from(expanded))); } catch { /* Optional persistence. */ }
    render();
    var next = visible.findIndex(function (item) { return item.node.path === path; });
    var button = matrix.querySelector('button[data-folder="' + next + '"]');
    if (button instanceof HTMLButtonElement) button.focus({ preventScroll: true });
  }

  function render() {
    visible = visibleNodes();
    var max = dsm.cells.reduce(function (n, cell) { return Math.max(n, cell.weight); }, 1);
    var weights = weightsInput.checked;
    var s = dsm.stats;
    $('stats').innerHTML =
      stat(s.folders, 'folders') + stat(s.files, 'files') + stat(s.dependencies, 'imports') +
      stat(dsm.cycles.length, 'architecture cycles', dsm.cycles.length ? 'warn' : '') +
      stat(s.errors, 'errors', s.errors ? 'err' : '') + stat(s.warnings, 'warnings', s.warnings ? 'warn' : '') +
      (liveStatus ? '<div class="stat live' + (liveStatus === 'live' ? '' : ' warn') + '"><b>&#9679;</b><span>' + liveStatus + '</span></div>' : '');

    var h = '<thead><tr><th scope="col" class="name">Path</th>';
    visible.forEach(function (entry, j) {
      var node = entry.node;
      var name = node.kind === 'file' ? fileLabel(node.path, label(node), 'vname') : '<span class="vname">' + esc(label(node)) + '</span>';
      h += '<th scope="col" class="col' + (entry.open ? ' open-band' : '') + '" title="' + esc(entry.node.path) +
        '" data-col="' + j + '">' + name + '</th>';
    });
    h += '</tr></thead><tbody>';
    visible.forEach(function (entry, i) {
      var node = entry.node;
      var title = node.path + (node.kind === 'folder' ? ' (' + node.files + ' files)' : '') + (node.layer ? ', layer ' + node.layer : '');
      var name = esc(label(node));
      var control = node.kind === 'folder'
        ? '<button type="button" class="folder" data-folder="' + i + '" aria-expanded="' + entry.open + '">' + name + '</button>'
        : fileLabel(node.path, label(node), 'file');
      h += '<tr data-row="' + i + '"' + (entry.open ? ' class="open-row"' : '') + '><th scope="row" class="name" title="' +
        esc(title) + '" style="--depth:' + entry.depth + '">' + control +
        (node.cyclic ? '<span class="cyc-mark" title="In a sibling dependency cycle"> ↻</span>' : '') + '</th>';
      visible.forEach(function (column, j) {
        var attrs = ' data-col="' + j + '"';
        var band = column.open ? ' open-band' : '';
        if (i === j || column.parent !== entry.parent) {
          h += '<td' + attrs + ' class="' + (i === j ? 'diag' : 'outside') + band + '"></td>';
          return;
        }
        var c = cells.get(cellKey(column.node.path, node.path));
        var cls = band;
        var style = '';
        if (c) {
          cls += ' dep' + (c.violation === 'error' ? ' err' : c.violation === 'warn' ? ' warn' : '') +
            (j > i ? ' up' : '') + (c.cyclic ? ' cyc' : '');
          var alpha = 0.35 + 0.65 * Math.log(1 + c.weight) / Math.log(1 + max);
          style = ' style="--strength:' + Math.round(alpha * 100) + '%"';
        }
        var caption = column.node.path + ' → ' + node.path + ': ' + (c?.weight ?? 0) + ' imports' + (c?.cyclic ? ', in a sibling cycle' : '');
        h += '<td' + attrs + ' class="' + cls + '"' + style + '><button type="button"' + (c ? '' : ' tabindex="-1"') + ' data-pair="' + j +
          '" aria-label="' + esc(caption) + '" title="' + esc(caption) + '">' + (weights ? c?.weight ?? '' : '') + '</button></td>';
      });
      h += '</tr>';
    });
    matrix.innerHTML = h + '</tbody>';
    if (!visible.length) matrix.innerHTML = '<caption>' + (filterInput.value.trim() ? 'No matching paths.' : 'No source files found.') + '</caption>';

    var vl = '';
    dsm.violations.forEach(function (v, k) {
      vl += '<li><button type="button" data-violation="' + k + '">' + violationLabel(v) + '</button></li>';
    });
    $('violations').innerHTML = vl || '<li class="muted">No violations.</li>';
    if (selected) {
      if (nodes.has(selected.from) && nodes.has(selected.to)) showPair(selected.from, selected.to);
      else {
        selected = null;
        $('detail').innerHTML = '<h2>Details</h2><p class="muted">Select a cell or a violation.</p>';
      }
    }
  }

  /** @param {number} value @param {string} label @param {string} [cls] */
  function stat(value, label, cls) { return '<div class="stat ' + (cls || '') + '"><b>' + value + '</b><span>' + label + '</span></div>'; }

  /** @param {Violation} v */
  function violationLabel(v) {
    return '<span class="tag ' + v.severity + '">' + v.severity + '</span>' + esc(v.message);
  }

  /** @param {DsmCell['edges']} edges */
  function edgeList(edges) {
    return '<ul class="edges">' + edges.map(function (e) {
      return '<li>' + fileLabel(e[0], e[0] + ':' + e[2]) + ' <span class="arrow">→</span> ' + fileLabel(e[1], e[1]) + '</li>';
    }).join('') + '</ul>';
  }

  /** @param {string} from @param {string} to */
  function showPair(from, to) {
    selected = { from: from, to: to };
    matrix.querySelector('td.sel')?.classList.remove('sel');
    var r = visible.findIndex(function (entry) { return entry.node.path === to; });
    var c = visible.findIndex(function (entry) { return entry.node.path === from; });
    matrix.querySelector('tr[data-row="' + r + '"] td[data-col="' + c + '"]')?.classList.add('sel');
    var cell = cells.get(cellKey(from, to));
    var fromLabel = nodes.get(from)?.kind === 'file' ? fileLabel(from, from) : esc(from);
    var toLabel = nodes.get(to)?.kind === 'file' ? fileLabel(to, to) : esc(to);
    var h = '<h2>Details</h2><p><b>' + fromLabel + '</b> → <b>' + toLabel + '</b></p>';
    if (!cell) { $('detail').innerHTML = h + '<p>No imports.</p>'; return; }
    h += '<p>' + cell.weight + (cell.weight === 1 ? ' import' : ' imports') + '</p>';
    if (cell.cyclic) h += '<p><span class="tag warn">cycle</span>These sibling paths are in the same dependency cycle.</p>';
    cell.violations.forEach(function (i) {
      var v = dsm.violations[i];
      h += '<p>' + violationLabel(v) + (v.reason ? '<br><span class="reason">' + esc(v.reason) + '</span>' : '') + '</p>';
    });
    $('detail').innerHTML = h + edgeList(cell.edges);
  }

  /** @param {number} k */
  function showViolation(k) {
    var v = dsm.violations[k];
    selected = null;
    matrix.querySelector('td.sel')?.classList.remove('sel');
    var edges = v.edges.map(function (e) { return /** @type {[string, string, number]} */ ([e.from, e.to, e.line]); });
    $('detail').innerHTML = '<h2>Details</h2><p>' + violationLabel(v) + '</p>' +
      (v.reason ? '<p class="reason">' + esc(v.reason) + '</p>' : '') + edgeList(edges);
  }

  /** @param {Event} e @param {string} selector */
  var closest = function (e, selector) { return /** @type {HTMLElement | null} */ (/** @type {Element} */ (e.target).closest(selector)); };
  matrix.addEventListener('mouseover', function (e) {
    var td = closest(e, 'td,th'); if (!td) return;
    matrix.querySelectorAll('.hl,.hlc').forEach(function (el) { el.classList.remove('hl', 'hlc'); });
    var tr = td.closest('tr'); if (tr?.dataset.row) tr.classList.add('hl');
    var col = td.dataset.col;
    if (col !== undefined) matrix.querySelectorAll('[data-col="' + col + '"]').forEach(function (el) { el.classList.add('hlc'); });
  });
  matrix.addEventListener('mouseleave', function () {
    matrix.querySelectorAll('.hl,.hlc').forEach(function (el) { el.classList.remove('hl', 'hlc'); });
  });
  matrix.addEventListener('click', function (e) {
    var button = closest(e, 'button');
    if (!button) return;
    if (button.dataset.folder !== undefined) toggle(Number(button.dataset.folder));
    if (button.dataset.pair !== undefined) {
      var row = closest(e, 'tr');
      showPair(visible[Number(button.dataset.pair)].node.path, visible[Number(row?.dataset.row)].node.path);
    }
  });
  $('violations').addEventListener('click', function (e) {
    var button = closest(e, 'button[data-violation]');
    if (button) showViolation(Number(button.dataset.violation));
  });
  filterInput.addEventListener('input', render);
  weightsInput.addEventListener('change', render);
  indexData();
  render();

  if (window.livePage) {
    window.livePage.onStatus(function (s) { liveStatus = s; render(); });
    window.livePage.on('dsm', function (next) { dsm = next; indexData(); render(); });
  }
})();
