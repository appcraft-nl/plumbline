// The matrix page draws sibling dependencies from window.__DSM__ and follows live updates when present.
// @ts-check
/** @import { DsmCell, DsmNode, Violation } from '@plumbline/core' */
/** @typedef {{ node: DsmNode, depth: number, parent: string, open: boolean }} VisibleNode */
(function () {
  var dsm = window.__DSM__;
  /** @param {string} id */
  var $ = function (id) { return /** @type {HTMLElement} */ (document.getElementById(id)); };
  var matrix = $('matrix');
  var detail = $('detail');
  var filterInput = /** @type {HTMLInputElement} */ ($('filter'));
  var weightsInput = /** @type {HTMLInputElement} */ ($('showWeights'));
  /** @param {unknown} s */
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); };
  /** @type {{ from: string, to: string } | { path: string } | null} */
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
    var encoded = esc(encodeURIComponent(path));
    var controls = '<button type="button" class="file-link" data-file="' + encoded +
      '" title="Show dependencies for ' + esc(path) + '">' + esc(name) + '</button>';
    if (window.livePage) {
      var open = 'Open ' + esc(path) + ' in editor';
      controls += '<button type="button" class="edit-file" data-open-file="' + encoded +
        '" title="' + open + '" aria-label="' + open + '"><span aria-hidden="true">&#9998;</span></button>';
    }
    return cls ? '<span class="file-header ' + cls + '">' + controls + '</span>' : controls;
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

  /** @param {string} path */
  function visibleAncestor(path) {
    var candidate = path;
    while (candidate) {
      if (visible.some(function (entry) { return entry.node.path === candidate; })) return candidate;
      candidate = candidate.slice(0, Math.max(0, candidate.lastIndexOf('/')));
    }
    return path;
  }

  /** @param {number} index @param {boolean} fromColumn */
  function toggle(index, fromColumn) {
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
    var button = matrix.querySelector((fromColumn ? 'thead' : 'tbody') + ' button[data-folder="' + next + '"]');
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
      var control = node.kind === 'folder'
        ? '<button type="button" class="folder vname" data-folder="' + j + '" aria-expanded="' + entry.open + '">' + esc(label(node)) + '</button>'
        : fileLabel(node.path, label(node), 'vname');
      h += '<th scope="col" class="col' + (entry.open ? ' open-band' : '') + '" title="' + esc(node.path) +
        '" data-col="' + j + '" style="--depth:' + entry.depth + '">' + control + '</th>';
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
        if (i === j) {
          h += '<td' + attrs + ' class="diag' + band + '"></td>';
          return;
        }
        var outside = column.parent !== entry.parent;
        var c = cells.get(cellKey(column.node.path, node.path));
        var cls = outside ? 'outside' + band : band;
        var style = '';
        if (c) {
          cls += ' dep' + (c.violation === 'error' ? ' err' : c.violation === 'warn' ? ' warn' : '') +
            (j > i ? ' up' : '') + (c.cyclic ? ' cyc' : '');
          var alpha = 0.35 + 0.65 * Math.log(1 + c.weight) / Math.log(1 + max);
          style = ' style="--strength:' + Math.round(alpha * 100) + '%"';
        }
        var pair = column.node.path + ' → ' + node.path;
        var caption = outside ? pair + ': show imports' : pair + ': ' + (c?.weight ?? 0) + ' imports' + (c?.cyclic ? ', in a sibling cycle' : '');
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
      if ('path' in selected && nodes.has(selected.path)) showPath(visibleAncestor(selected.path));
      else if ('from' in selected && nodes.has(selected.from) && nodes.has(selected.to)) showPair(visibleAncestor(selected.from), visibleAncestor(selected.to));
      else {
        selected = null;
        detail.innerHTML = '<h2>Details</h2><p class="muted">Select a file, cell or violation.</p>';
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

  function clearSelectionHighlight() {
    matrix.querySelectorAll('.sel,.sel-row,.sel-col').forEach(function (el) {
      el.classList.remove('sel', 'sel-row', 'sel-col');
    });
  }

  /** @param {string} from @param {string} to */
  function highlightSelection(from, to) {
    clearSelectionHighlight();
    var r = visible.findIndex(function (entry) { return entry.node.path === to; });
    var c = visible.findIndex(function (entry) { return entry.node.path === from; });
    if (r >= 0) matrix.querySelector('tr[data-row="' + r + '"]')?.classList.add('sel-row');
    if (c >= 0) matrix.querySelectorAll('[data-col="' + c + '"]').forEach(function (el) { el.classList.add('sel-col'); });
    if (r >= 0 && c >= 0) matrix.querySelector('tr[data-row="' + r + '"] td[data-col="' + c + '"]')?.classList.add('sel');
  }

  /** @param {string} path @param {string} file */
  function containsPath(path, file) {
    return file === path || file.startsWith(path + '/');
  }

  /** @param {string} path */
  function showPath(path) {
    selected = { path: path };
    var isFolder = nodes.get(path)?.kind === 'folder';
    if (isFolder) highlightSelection(path, path);
    else clearSelectionHighlight();
    /** @type {DsmCell['edges']} */
    var outgoing = [];
    /** @type {DsmCell['edges']} */
    var incoming = [];
    for (var cell of dsm.cells) {
      for (var edge of cell.edges) {
        var sourceInside = containsPath(path, edge[0]);
        var targetInside = containsPath(path, edge[1]);
        if (sourceInside && !targetInside) outgoing.push(edge);
        if (targetInside && !sourceInside) incoming.push(edge);
      }
    }
    detail.innerHTML = '<h2 tabindex="-1">Dependencies</h2><p><b>' + esc(path) + '</b></p>' +
      '<h3>Imports</h3>' + (outgoing.length ? edgeList(outgoing) : '<p class="muted">No imports.</p>') +
      '<h3>Imported by</h3>' + (incoming.length ? edgeList(incoming) : '<p class="muted">No files import this ' + (isFolder ? 'folder' : 'file') + '.</p>');
  }

  /** @param {string} from @param {string} to */
  function showPair(from, to) {
    selected = { from: from, to: to };
    highlightSelection(from, to);
    var cell = cells.get(cellKey(from, to));
    /** @param {string} source @param {string} target */
    function matchesPair(source, target) {
      return containsPath(from, source) && containsPath(to, target);
    }
    var edges = cell?.edges ?? dsm.cells.flatMap(function (candidate) {
      return candidate.edges.filter(function (edge) { return matchesPair(edge[0], edge[1]); });
    });
    var fromFile = nodes.get(from)?.kind === 'file';
    var toFile = nodes.get(to)?.kind === 'file';
    var h = '<h2>Details</h2>';
    if (!cell || !edges.length || !fromFile || !toFile) {
      var fromLabel = fromFile ? fileLabel(from, from) : esc(from);
      var toLabel = toFile ? fileLabel(to, to) : esc(to);
      h += '<p><b>' + fromLabel + '</b> → <b>' + toLabel + '</b></p>';
    }
    if (!edges.length) { detail.innerHTML = h + '<p>No imports.</p>'; return; }
    if (cell) h += '<p>' + cell.weight + (cell.weight === 1 ? ' import' : ' imports') + '</p>';
    if (cell?.cyclic) h += '<p><span class="tag warn">cycle</span>These sibling paths are in the same dependency cycle.</p>';
    var violations = cell ? cell.violations.map(function (i) { return dsm.violations[i]; }) :
      dsm.violations.filter(function (v) {
        return v.edges.some(function (edge) { return matchesPair(edge.from, edge.to); });
      });
    violations.forEach(function (v) {
      h += '<p>' + violationLabel(v) + (v.reason ? '<br><span class="reason">' + esc(v.reason) + '</span>' : '') + '</p>';
    });
    detail.innerHTML = h + edgeList(edges);
  }

  /** @param {number} k */
  function showViolation(k) {
    var v = dsm.violations[k];
    selected = null;
    clearSelectionHighlight();
    var edges = v.edges.map(function (e) { return /** @type {[string, string, number]} */ ([e.from, e.to, e.line]); });
    detail.innerHTML = '<h2>Details</h2><p>' + violationLabel(v) + '</p>' +
      (v.reason ? '<p class="reason">' + esc(v.reason) + '</p>' : '') + edgeList(edges);
  }

  function setupSidebarResize() {
    var layout = $('matrix-layout');
    var handle = $('sidebar-resize');
    var minWidth = 240;
    var preferredWidth = 360;
    var startX = 0;
    var startWidth = preferredWidth;

    function maxWidth() {
      return Math.max(minWidth, Math.floor(document.documentElement.clientWidth / 2));
    }

    /** @param {number} width */
    function clampWidth(width) {
      return Math.min(maxWidth(), Math.max(minWidth, Math.round(width)));
    }

    function applyWidth() {
      var width = clampWidth(preferredWidth);
      layout.style.setProperty('--sidebar-width', width + 'px');
      handle.setAttribute('aria-valuemax', String(maxWidth()));
      handle.setAttribute('aria-valuenow', String(width));
    }

    /** @param {number} width */
    function resizeTo(width) {
      preferredWidth = clampWidth(width);
      applyWidth();
    }

    handle.addEventListener('pointerdown', function (e) {
      if (!e.isPrimary || e.button !== 0) return;
      startX = e.clientX;
      startWidth = clampWidth(preferredWidth);
      handle.setPointerCapture(e.pointerId);
    });
    handle.addEventListener('pointermove', function (e) {
      if (!handle.hasPointerCapture(e.pointerId)) return;
      resizeTo(startWidth + startX - e.clientX);
    });
    handle.addEventListener('keydown', function (e) {
      var width = clampWidth(preferredWidth);
      switch (e.key) {
        case 'ArrowLeft': width += 20; break;
        case 'ArrowRight': width -= 20; break;
        case 'Home': width = minWidth; break;
        case 'End': width = maxWidth(); break;
        default: return;
      }
      e.preventDefault();
      resizeTo(width);
    });
    handle.setAttribute('aria-valuemin', String(minWidth));
    window.addEventListener('resize', applyWidth);
    applyWidth();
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
    if (button.dataset.folder !== undefined) toggle(Number(button.dataset.folder), button.closest('thead') !== null);
    if (button.dataset.file !== undefined) showPath(decodeURIComponent(button.dataset.file));
    if (button.dataset.pair !== undefined) {
      var row = closest(e, 'tr');
      showPair(visible[Number(button.dataset.pair)].node.path, visible[Number(row?.dataset.row)].node.path);
    }
  });
  detail.addEventListener('click', function (e) {
    var path = closest(e, 'button[data-file]')?.dataset.file;
    if (path === undefined) return;
    showPath(decodeURIComponent(path));
    detail.querySelector('h2')?.focus();
  });
  $('violations').addEventListener('click', function (e) {
    var button = closest(e, 'button[data-violation]');
    if (button) showViolation(Number(button.dataset.violation));
  });
  filterInput.addEventListener('input', render);
  weightsInput.addEventListener('change', render);
  setupSidebarResize();
  indexData();
  render();

  if (window.livePage) {
    window.livePage.onStatus(function (s) { liveStatus = s; render(); });
    window.livePage.on('dsm', function (next) { dsm = next; indexData(); render(); });
  }
})();
