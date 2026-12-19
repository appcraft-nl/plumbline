// The matrix page draws sibling dependencies from window.__DSM__ and follows live updates when present.
// @ts-check
/** @import { DsmCell, DsmNode, Violation } from '@plumbline/core' */
/** @typedef {{ node: DsmNode, depth: number, parent: string, open: boolean }} VisibleNode */
(function () {
  let dsm = window.__DSM__;
  /** @param {string} id */
  const $ = function (id) { return /** @type {HTMLElement} */ (document.getElementById(id)); };
  const matrix = $('matrix');
  const detail = $('detail');
  const filterInput = /** @type {HTMLInputElement} */ ($('filter'));
  const weightsInput = /** @type {HTMLInputElement} */ ($('showWeights'));
  const weightKindInput = /** @type {HTMLSelectElement} */ ($('weightKind'));
  /** @param {unknown} s */
  const esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); };
  /** A violation is kept by its message, which survives live updates that renumber the list. */
  /** @type {{ from: string, to: string } | { path: string } | { violation: string } | null} */
  let selected = null;
  /** @type {'live' | 'reconnecting' | null} */
  let liveStatus = null;
  const storageKey = 'plumbline:folders:' + dsm.root;
  /** Where folder choices are kept: the host's storage (a VS Code webview's state), else localStorage. */
  const storage = window.livePage?.storage ?? {
    /** @param {string} key */ get: function (key) { return localStorage.getItem(key); },
    /** @param {string} key @param {string} value */ set: function (key, value) { localStorage.setItem(key, value); },
  };
  const expanded = readExpansion();
  /** Cells weighed by imports, or by uses where the host counts them (requestUses). */
  const usesKey = 'plumbline:weights';
  const canCountUses = typeof window.livePage?.requestUses === 'function';
  /** @type {'imports' | 'uses'} */
  let weightKind = canCountUses && readStorage(usesKey) === 'uses' ? 'uses' : 'imports';
  /** Uses per cell key, as the host counted them: null where no language server had data. @type {Map<string, number | null>} */
  const uses = new Map();
  /** The cells last asked for, and the selected one among them. Answers shrink what is missing but need no new request:
   * only cells not asked for yet, or another selected cell, do. @type {Set<string>} */
  let usesRequested = new Set();
  /** @type {string | null} */
  let usesPriority = null;
  /** Set when the user picks "by uses": the next request asks the host to count again rather than reuse its counts. */
  let usesFresh = false;
  /** @type {VisibleNode[]} */
  let visible = [];
  /** @type {Map<string, DsmNode>} */
  const nodes = new Map();
  /** @type {Map<string, DsmCell>} */
  let cells = new Map();
  /** The cell that holds each import: every edge sits in exactly one. @type {Map<string, DsmCell>} */
  let edgeCells = new Map();

  /** @param {string} key */
  function readStorage(key) {
    try { return storage.get(key); } catch { return null; }
  }

  function readExpansion() {
    /** @type {Map<string, boolean>} */
    const choices = new Map();
    try {
      const saved = JSON.parse(readStorage(storageKey) || '[]');
      if (Array.isArray(saved)) saved.forEach(function (item) {
        if (Array.isArray(item) && typeof item[0] === 'string' && typeof item[1] === 'boolean') choices.set(item[0], item[1]);
      });
    } catch { /* Storage may be unavailable in standalone reports. */ }
    return choices;
  }

  /** @param {string} from @param {string} to */
  function cellKey(from, to) { return JSON.stringify([from, to]); }

  /** @param {DsmCell['edges'][number]} edge */
  function edgeKey(edge) { return JSON.stringify([edge.from, edge.to, edge.line]); }

  /** @param {DsmNode} node */
  function label(node) { return node.path.slice(node.path.lastIndexOf('/') + 1); }

  /** A file's name, which shows its dependencies, and in a live page a button that opens it (at `line`, where the
   * host can). @param {string} path @param {string} name @param {string} [cls] @param {number} [line] */
  function fileLabel(path, name, cls, line) {
    const encoded = esc(encodeURIComponent(path));
    let controls = '<button type="button" class="file-link" data-file="' + encoded +
      '" title="Show dependencies for ' + esc(path) + '">' + esc(name) + '</button>';
    if (window.livePage) {
      const open = 'Open ' + esc(path) + (line ? ' at line ' + line : '') + ' in editor';
      controls += '<button type="button" class="edit-file" data-open-file="' + encoded + '"' +
        (line ? ' data-line="' + line + '"' : '') +
        ' title="' + open + '" aria-label="' + open + '"><span aria-hidden="true">&#9998;</span></button>';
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
    edgeCells = new Map(dsm.cells.flatMap(function (cell) {
      return cell.edges.map(function (edge) { return /** @type {[string, DsmCell]} */ ([edgeKey(edge), cell]); });
    }));
  }

  function visibleNodes() {
    const filter = filterInput.value.trim().toLowerCase();
    const matches = new Set();
    if (filter) nodes.forEach(function (node) {
      if (!node.path.toLowerCase().includes(filter)) return;
      let path = node.path;
      while (path) {
        matches.add(path);
        path = path.slice(0, Math.max(0, path.lastIndexOf('/')));
      }
    });
    /** @type {VisibleNode[]} */
    const result = [];
    /** @param {DsmNode[]} group @param {string} parent @param {number} depth @param {boolean} openByDefault */
    function visit(group, parent, depth, openByDefault) {
      group.forEach(function (node) {
        if (filter && !matches.has(node.path)) return;
        const open = node.kind === 'folder' && (filter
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
    let candidate = path;
    while (candidate) {
      if (visible.some(function (entry) { return entry.node.path === candidate; })) return candidate;
      candidate = candidate.slice(0, Math.max(0, candidate.lastIndexOf('/')));
    }
    return path;
  }

  /** @param {number} index @param {boolean} fromColumn */
  function toggle(index, fromColumn) {
    const entry = visible[index];
    /** @type {DsmNode | null} */
    let node = entry.node;
    const path = node.path;
    if (filterInput.value.trim()) filterInput.value = '';
    do {
      expanded.set(node.path, !entry.open);
      node = node.children.length === 1 && node.children[0].kind === 'folder' ? node.children[0] : null;
    } while (node);
    saveExpansion();
    render();
    const next = visible.findIndex(function (item) { return item.node.path === path; });
    const button = matrix.querySelector((fromColumn ? 'thead' : 'tbody') + ' button[data-folder="' + next + '"]');
    if (button instanceof HTMLButtonElement) button.focus({ preventScroll: true });
  }

  function saveExpansion() {
    try { storage.set(storageKey, JSON.stringify(Array.from(expanded))); } catch { /* Optional persistence. */ }
  }

  /** Opens the folders around a file, shows its dependencies and scrolls its row into view. @param {string} path */
  function reveal(path) {
    if (nodes.get(path)?.kind !== 'file') return;
    filterInput.value = '';
    for (let i = path.indexOf('/'); i !== -1; i = path.indexOf('/', i + 1)) expanded.set(path.slice(0, i), true);
    saveExpansion();
    render();
    showPath(path);
    matrix.querySelector('tbody tr[data-row="' + visibleIndex(path) + '"] th')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function render() {
    visible = visibleNodes();
    const byUses = weightKind === 'uses';
    const max = dsm.cells.reduce(function (n, cell) { return Math.max(n, weightOf(cell) || 0); }, 1);
    const weights = weightsInput.checked;
    $('legend-nolsp').hidden = !byUses;
    const s = dsm.stats;
    $('stats').innerHTML =
      stat(s.folders, 'folders') + stat(s.files, 'files') + stat(s.dependencies, 'imports') +
      stat(dsm.cycles.length, 'architecture cycles', dsm.cycles.length ? 'warn' : '') +
      stat(s.errors, 'errors', s.errors ? 'err' : '') + stat(s.warnings, 'warnings', s.warnings ? 'warn' : '') +
      (liveStatus ? '<div class="stat live' + (liveStatus === 'live' ? '' : ' warn') + '"><b>&#9679;</b><span>' + liveStatus + '</span></div>' : '');

    let h = '<thead><tr><th scope="col" class="name">Path</th>';
    visible.forEach(function (entry, j) {
      const node = entry.node;
      const control = node.kind === 'folder'
        ? '<button type="button" class="folder vname" data-folder="' + j + '" aria-expanded="' + entry.open + '">' + esc(label(node)) + '</button>'
        : fileLabel(node.path, label(node), 'vname');
      h += '<th scope="col" class="col' + (entry.open ? ' open-band' : '') + '" title="' + esc(node.path) +
        '" data-col="' + j + '" style="--depth:' + entry.depth + '">' + control + '</th>';
    });
    h += '</tr></thead><tbody>';
    visible.forEach(function (entry, i) {
      const node = entry.node;
      const title = node.path + (node.kind === 'folder' ? ' (' + node.files + ' files)' : '') + (node.layer ? ', layer ' + node.layer : '');
      const name = esc(label(node));
      const control = node.kind === 'folder'
        ? '<button type="button" class="folder" data-folder="' + i + '" aria-expanded="' + entry.open + '">' + name + '</button>'
        : fileLabel(node.path, label(node), 'file');
      h += '<tr data-row="' + i + '"' + (entry.open ? ' class="open-row"' : '') + '><th scope="row" class="name" title="' +
        esc(title) + '" style="--depth:' + entry.depth + '">' + control +
        (node.cyclic ? '<span class="cyc-mark" title="In a sibling dependency cycle"> ↻</span>' : '') + '</th>';
      visible.forEach(function (column, j) {
        const attrs = ' data-col="' + j + '"';
        const band = column.open ? ' open-band' : '';
        if (i === j) {
          h += '<td' + attrs + ' class="diag' + band + '"></td>';
          return;
        }
        const outside = column.parent !== entry.parent;
        const c = cells.get(cellKey(column.node.path, node.path));
        let cls = outside ? 'outside' + band : band;
        let style = '';
        const weight = c ? weightOf(c) : undefined;
        if (c) {
          const u = uses.get(cellKey(c.from, c.to));
          cls += ' dep' + (c.violation === 'error' ? ' err' : c.violation === 'warn' ? ' warn' : '') +
            (j > i ? ' up' : '') + (c.cyclic ? ' cyc' : '') + (byUses ? (u === null ? ' nolsp' : u === undefined ? ' pending' : '') : '');
          const alpha = 0.35 + 0.65 * Math.log(1 + (weight || 0)) / Math.log(1 + max);
          style = ' style="--strength:' + Math.round(alpha * 100) + '%"';
        }
        const pair = column.node.path + ' → ' + node.path;
        const caption = outside ? pair + ': show imports' : pair + ': ' + (c?.weight ?? 0) + ' imports' + (c && byUses ? ', ' + usesText(c) : '') +
          (c?.cyclic ? ', in a sibling cycle' : '');
        const text = !weights || !c ? '' : weight === undefined ? '…' : weight === null ? '' : weight;
        h += '<td' + attrs + ' class="' + cls + '"' + style + '><button type="button"' + (c ? '' : ' tabindex="-1"') + ' data-pair="' + j +
          '" aria-label="' + esc(caption) + '" title="' + esc(caption) + '">' + text + '</button></td>';
      });
      h += '</tr>';
    });
    matrix.innerHTML = h + '</tbody>';
    if (!visible.length) matrix.innerHTML = '<caption>' + (filterInput.value.trim() ? 'No matching paths.' : 'No source files found.') + '</caption>';

    let vl = '';
    dsm.violations.forEach(function (v, k) {
      vl += '<li><button type="button" data-violation="' + k + '">' + violationLabel(v) + '</button></li>';
    });
    $('violations').innerHTML = vl || '<li class="muted">No violations.</li>';
    weightKindInput.value = weightKind;
    if (selected) {
      const message = 'violation' in selected ? selected.violation : null;
      const violation = dsm.violations.findIndex(function (v) { return v.message === message; });
      if ('path' in selected && nodes.has(selected.path)) showPath(visibleAncestor(selected.path));
      else if ('from' in selected && nodes.has(selected.from) && nodes.has(selected.to)) showPair(visibleAncestor(selected.from), visibleAncestor(selected.to));
      else if (violation >= 0) showViolation(violation);
      else {
        selected = null;
        detail.innerHTML = '<h2>Details</h2><p class="muted">Select a file, cell or violation.</p>';
      }
    }
    requestUses();
  }

  /**
   * A cell's weight as the matrix shows it: its imports, or its uses (null: no language data, undefined: not counted yet).
   * @param {DsmCell} cell @returns {number | null | undefined}
   */
  function weightOf(cell) {
    return weightKind === 'uses' ? uses.get(cellKey(cell.from, cell.to)) : cell.weight;
  }

  /** @param {DsmCell} cell */
  function usesText(cell) {
    const u = uses.get(cellKey(cell.from, cell.to));
    return u === undefined ? 'counting uses' : u === null ? 'no language data for uses' : u + (u === 1 ? ' use' : ' uses');
  }

  function forgetUsesRequest() {
    usesRequested = new Set();
    usesPriority = null;
  }

  /** Asks the host to count the uses of the cells in view that it has not counted, the selected cell first. */
  function requestUses() {
    if (weightKind !== 'uses' || !window.livePage?.requestUses) return;
    /** @type {[string, string][]} */
    const want = [];
    const seen = new Set();
    /** @param {string} from @param {string} to */
    function add(from, to) {
      const key = cellKey(from, to);
      if (cells.has(key) && !uses.has(key) && !seen.has(key)) { seen.add(key); want.push([from, to]); }
    }
    const priority = selected && 'from' in selected ? cellKey(visibleAncestor(selected.from), visibleAncestor(selected.to)) : '';
    if (selected && 'from' in selected) add(visibleAncestor(selected.from), visibleAncestor(selected.to));
    visible.forEach(function (row) { visible.forEach(function (column) { add(column.node.path, row.node.path); }); });
    const fresh = want.some(function (pair) { return !usesRequested.has(cellKey(pair[0], pair[1])); });
    if (!fresh && priority === usesPriority) return;
    usesRequested = new Set(want.map(function (pair) { return cellKey(pair[0], pair[1]); }));
    usesPriority = priority;
    if (!want.length) return;
    window.livePage.requestUses(want, usesFresh);
    usesFresh = false;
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
      return '<li>' + fileLabel(e.from, e.from + ':' + e.line, undefined, e.line) + ' <span class="arrow">→</span> ' + fileLabel(e.to, e.to) + '</li>';
    }).join('') + '</ul>';
  }

  function clearSelectionHighlight() {
    matrix.querySelectorAll('.sel,.sel-row,.sel-col').forEach(function (el) {
      el.classList.remove('sel', 'sel-row', 'sel-col');
    });
  }

  /** @param {string} path */
  function visibleIndex(path) { return visible.findIndex(function (entry) { return entry.node.path === path; }); }

  /** @param {string} from @param {string} to */
  function cellElement(from, to) {
    const r = visibleIndex(to);
    const c = visibleIndex(from);
    return r >= 0 && c >= 0 ? matrix.querySelector('tr[data-row="' + r + '"] td[data-col="' + c + '"]') : null;
  }

  /** @param {string} from @param {string} to */
  function highlightSelection(from, to) {
    clearSelectionHighlight();
    const r = visibleIndex(to);
    const c = visibleIndex(from);
    if (r >= 0) matrix.querySelector('tr[data-row="' + r + '"]')?.classList.add('sel-row');
    if (c >= 0) matrix.querySelectorAll('[data-col="' + c + '"]').forEach(function (el) { el.classList.add('sel-col'); });
    cellElement(from, to)?.classList.add('sel');
  }

  /**
   * Marks the cells that hold a violation's imports, as the matrix shows them now: a collapsed folder
   * stands in for the paths inside it. A single cell also gets its row and column, like a clicked cell.
   * @param {Violation} v
   */
  function highlightViolation(v) {
    /** @type {Map<string, [string, string]>} */
    const pairs = new Map();
    v.edges.forEach(function (edge) {
      const cell = edgeCells.get(edgeKey(edge));
      if (!cell) return;
      const from = visibleAncestor(cell.from);
      const to = visibleAncestor(cell.to);
      pairs.set(cellKey(from, to), [from, to]);
    });
    const found = Array.from(pairs.values());
    if (found.length === 1) return highlightSelection(found[0][0], found[0][1]);
    clearSelectionHighlight();
    found.forEach(function (pair) { cellElement(pair[0], pair[1])?.classList.add('sel'); });
  }

  /** @param {string} path @param {string} file */
  function containsPath(path, file) {
    return file === path || file.startsWith(path + '/');
  }

  /** @param {string} path */
  function showPath(path) {
    selected = { path: path };
    const isFolder = nodes.get(path)?.kind === 'folder';
    if (isFolder) highlightSelection(path, path);
    else clearSelectionHighlight();
    /** @type {DsmCell['edges']} */
    const outgoing = [];
    /** @type {DsmCell['edges']} */
    const incoming = [];
    for (const cell of dsm.cells) {
      for (const edge of cell.edges) {
        const sourceInside = containsPath(path, edge.from);
        const targetInside = containsPath(path, edge.to);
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
    const cell = cells.get(cellKey(from, to));
    /** @param {string} source @param {string} target */
    function matchesPair(source, target) {
      return containsPath(from, source) && containsPath(to, target);
    }
    // Each edge sits in exactly one cell, so scanning them all works for sibling cells and for any other pair alike.
    const edges = dsm.cells.flatMap(function (candidate) {
      return candidate.edges.filter(function (edge) { return matchesPair(edge.from, edge.to); });
    });
    const fromFile = nodes.get(from)?.kind === 'file';
    const toFile = nodes.get(to)?.kind === 'file';
    let h = '<h2>Details</h2>';
    if (!cell || !edges.length || !fromFile || !toFile) {
      const fromLabel = fromFile ? fileLabel(from, from) : esc(from);
      const toLabel = toFile ? fileLabel(to, to) : esc(to);
      h += '<p><b>' + fromLabel + '</b> → <b>' + toLabel + '</b></p>';
    }
    if (!edges.length) { detail.innerHTML = h + '<p>No imports.</p>'; return; }
    if (cell) h += '<p>' + cell.weight + (cell.weight === 1 ? ' import' : ' imports') + (weightKind === 'uses' ? ', ' + usesText(cell) : '') + '</p>';
    if (cell?.cyclic) h += cycleExplanation(cell);
    const violations = dsm.violations.filter(function (v) {
      return v.edges.some(function (edge) { return matchesPair(edge.from, edge.to); });
    });
    violations.forEach(function (v) {
      h += '<p>' + violationLabel(v) + (v.reason ? '<br><span class="reason">' + esc(v.reason) + '</span>' : '') +
        '<br><span class="fix">' + esc(v.fix) + '</span></p>';
    });
    detail.innerHTML = h + edgeList(edges);
    requestUses();
  }

  /** @param {string} path */
  function baseName(path) { return path.slice(path.lastIndexOf('/') + 1); }

  /** Why a cell is in a sibling cycle, and whether its imports are the ones to remove. @param {DsmCell} cell */
  function cycleExplanation(cell) {
    const tag = '<p><span class="tag warn">cycle</span>';
    if (!cell.loop) return tag + 'These sibling paths are in the same dependency cycle.</p>';
    const loop = '<b>' + cell.loop.map(function (path) { return esc(baseName(path)); }).join(' → ') + '</b>';
    if (cell.breaksCycle) {
      return tag + 'This import closes the loop ' + loop + '. Remove it to break the cycle: move the code it uses ' +
        'to a place both sides may depend on, or have the caller pass it in.</p>';
    }
    /** @type {string[]} */
    const breaks = [];
    cell.loop.forEach(function (from, i) {
      const to = /** @type {string[]} */ (cell.loop)[i + 1];
      if (to !== undefined && cells.get(cellKey(from, to))?.breaksCycle) {
        breaks.push('<button type="button" class="file-link" data-from="' + esc(encodeURIComponent(from)) + '" data-to="' +
          esc(encodeURIComponent(to)) + '">' + esc(baseName(from)) + ' → ' + esc(baseName(to)) + '</button>');
      }
    });
    return tag + 'This import is in the loop ' + loop + '.' +
      (breaks.length ? ' It can stay: remove ' + breaks.join(' and ') + ' to break the cycle.' : '') + '</p>';
  }

  /** @param {number} k */
  function showViolation(k) {
    const v = dsm.violations[k];
    selected = { violation: v.message };
    highlightViolation(v);
    detail.innerHTML = '<h2>Details</h2><p>' + violationLabel(v) + '</p>' +
      (v.reason ? '<p class="reason">' + esc(v.reason) + '</p>' : '') + '<p class="fix">' + esc(v.fix) + '</p>' + edgeList(v.edges);
  }

  function setupSidebarResize() {
    const layout = $('matrix-layout');
    const handle = $('sidebar-resize');
    const minWidth = 240;
    let preferredWidth = 360;
    let startX = 0;
    let startWidth = preferredWidth;

    function maxWidth() {
      return Math.max(minWidth, Math.floor(document.documentElement.clientWidth / 2));
    }

    /** @param {number} width */
    function clampWidth(width) {
      return Math.min(maxWidth(), Math.max(minWidth, Math.round(width)));
    }

    function applyWidth() {
      const width = clampWidth(preferredWidth);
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
      let width = clampWidth(preferredWidth);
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
  const closest = function (e, selector) { return /** @type {HTMLElement | null} */ (/** @type {Element} */ (e.target).closest(selector)); };
  /** @type {HTMLElement | null} */
  let hovered = null; // mouseover fires for every child element: only a new cell re-highlights the table
  matrix.addEventListener('mouseover', function (e) {
    const td = closest(e, 'td,th'); if (!td || td === hovered) return;
    hovered = td;
    matrix.querySelectorAll('.hl,.hlc').forEach(function (el) { el.classList.remove('hl', 'hlc'); });
    const tr = td.closest('tr'); if (tr?.dataset.row) tr.classList.add('hl');
    const col = td.dataset.col;
    if (col !== undefined) matrix.querySelectorAll('[data-col="' + col + '"]').forEach(function (el) { el.classList.add('hlc'); });
  });
  matrix.addEventListener('mouseleave', function () {
    hovered = null;
    matrix.querySelectorAll('.hl,.hlc').forEach(function (el) { el.classList.remove('hl', 'hlc'); });
  });
  matrix.addEventListener('click', function (e) {
    const button = closest(e, 'button');
    if (!button) return;
    if (button.dataset.folder !== undefined) toggle(Number(button.dataset.folder), button.closest('thead') !== null);
    if (button.dataset.file !== undefined) showPath(decodeURIComponent(button.dataset.file));
    if (button.dataset.pair !== undefined) {
      const row = closest(e, 'tr');
      showPair(visible[Number(button.dataset.pair)].node.path, visible[Number(row?.dataset.row)].node.path);
    }
  });
  detail.addEventListener('click', function (e) {
    const pair = closest(e, 'button[data-from]');
    if (pair) {
      showPair(decodeURIComponent(pair.dataset.from || ''), decodeURIComponent(pair.dataset.to || ''));
      matrix.querySelector('td.sel')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      return;
    }
    const path = closest(e, 'button[data-file]')?.dataset.file;
    if (path === undefined) return;
    showPath(decodeURIComponent(path));
    detail.querySelector('h2')?.focus();
  });
  $('violations').addEventListener('click', function (e) {
    const button = closest(e, 'button[data-violation]');
    if (!button) return;
    showViolation(Number(button.dataset.violation));
    matrix.querySelector('td.sel')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
  filterInput.addEventListener('input', render);
  weightsInput.addEventListener('change', render);
  weightKindInput.hidden = !canCountUses;
  weightKindInput.addEventListener('change', function () {
    weightKind = weightKindInput.value === 'uses' ? 'uses' : 'imports';
    try { storage.set(usesKey, weightKind); } catch { /* Optional persistence. */ }
    uses.clear();
    usesFresh = true;
    forgetUsesRequest();
    render();
  });
  setupSidebarResize();
  indexData();
  render();

  if (window.livePage) {
    window.livePage.onStatus(function (s) { liveStatus = s; render(); });
    window.livePage.on('dsm', function (next) { dsm = next; uses.clear(); forgetUsesRequest(); indexData(); render(); });
    window.livePage.on('uses', function (results) {
      results.forEach(function (r) { uses.set(cellKey(r[0], r[1]), r[2]); });
      render();
    });
    window.livePage.on('select', reveal);
  }
})();
