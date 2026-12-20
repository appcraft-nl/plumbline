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
  /** A selected path keeps its row and column marked when it is a folder, or a file picked from the layers (`mark`);
   * a glob from the layers keeps the rows and columns of its matches marked.
   * @type {{ from: string, to: string } | { path: string, mark?: boolean } | { glob: string } | { violation: string } | null} */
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
  /** The cells between the paths in view, sibling or not (cells.js). @type {Map<string, DsmCell & { derived?: true }>} */
  let shown = new Map();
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
    if (nodes.get(path)?.kind === 'file') selectPath(path);
  }

  /**
   * Opens the folders around a file or folder, shows its dependencies and scrolls its row into view.
   * @param {string} path @param {boolean} [mark] keep its row and column marked, even for a file
   */
  function selectPath(path, mark) {
    filterInput.value = '';
    for (let i = path.indexOf('/'); i !== -1; i = path.indexOf('/', i + 1)) expanded.set(path.slice(0, i), true);
    saveExpansion();
    render();
    showPath(path, mark);
    matrix.querySelector('tbody tr[data-row="' + visibleIndex(path) + '"] th')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function render() {
    visible = visibleNodes();
    shown = window.matrixCells(dsm, visible.map(function (entry) { return entry.node.path; }), cellKey);
    const byUses = weightKind === 'uses';
    const max = Array.from(shown.values()).reduce(function (n, cell) { return Math.max(n, weightOf(cell) || 0); }, 1);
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
      h += '<th scope="col" class="col' + (entry.open ? ' open-band' : '') + '" title="' +
        esc(node.path + (node.responsibility ? ': ' + node.responsibility : '')) +
        '" data-col="' + j + '" style="--depth:' + entry.depth + '">' + control + '</th>';
    });
    h += '</tr></thead><tbody>';
    visible.forEach(function (entry, i) {
      const node = entry.node;
      const title = node.path + (node.kind === 'folder' ? ' (' + node.files + ' files)' : '') + (node.layer ? ', layer ' + node.layer : '') +
        (node.responsibility ? ': ' + node.responsibility : '');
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
        const c = shown.get(cellKey(column.node.path, node.path));
        let cls = outside && !c ? 'outside' + band : band;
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
        const caption = outside && !c ? pair + ': show imports' : pair + ': ' + (c?.weight ?? 0) + ' imports' + (c && byUses ? ', ' + usesText(c) : '') +
          (c?.cyclic ? (c.derived ? ', in a dependency cycle' : ', in a sibling cycle') : '');
        const text = !weights || !c ? '' : weight === undefined ? '…' : weight === null ? '' : weight;
        h += '<td' + attrs + ' class="' + cls + '"' + style + '><button type="button"' + (c ? '' : ' tabindex="-1"') + ' data-pair="' + j +
          '" aria-label="' + esc(caption) + '" title="' + esc(caption) + '">' + text + '</button></td>';
      });
      h += '</tr>';
    });
    matrix.innerHTML = h + '</tbody>';
    if (!visible.length) matrix.innerHTML = '<caption>' + (filterInput.value.trim() ? 'No matching paths.' : 'No source files found.') + '</caption>';

    let vl = '';
    // data-violation keeps each one's index in dsm.violations
    errorsFirst(dsm.violations).forEach(function (v) {
      vl += '<li><button type="button" data-violation="' + dsm.violations.indexOf(v) + '">' + violationLabel(v) + '</button></li>';
    });
    $('violations').innerHTML = vl || '<li class="muted">No violations.</li>';
    $('violation-count').textContent = dsm.violations.length ? String(dsm.violations.length) : '';
    $('violation-count').className = 'count' + (s.errors ? ' err' : s.warnings ? ' warn' : '');
    renderLayers();
    weightKindInput.value = weightKind;
    if (selected) {
      const message = 'violation' in selected ? selected.violation : null;
      const violation = dsm.violations.findIndex(function (v) { return v.message === message; });
      if ('glob' in selected) showGlob(selected.glob);
      else if ('path' in selected && nodes.has(selected.path)) showPath(visibleAncestor(selected.path), selected.mark);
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
      if (shown.has(key) && !uses.has(key) && !seen.has(key)) { seen.add(key); want.push([from, to]); }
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

  /**
   * The architecture's layers as a diagram, top to bottom: a row of boxes per layer, siblings side by side, each box
   * with its path's responsibility and the violations in the paths it covers. A box's border shows its worst layer or
   * rule violation and amber hatching shows a cycle, so a box with both shows both. The red badge counts the layer and
   * rule errors; the amber one the warnings and the cycles, which show in amber whatever their severity.
   * No panel without layers.
   */
  function renderLayers() {
    $('layers-panel').hidden = !dsm.layers.length;
    const last = Math.max(1, dsm.layers.length - 1);
    $('layers').innerHTML = dsm.layers.map(function (l, i) {
      const boxes = l.paths.map(function (p) {
        const found = dsm.violations.filter(function (v) {
          return (v.cycle ?? [v.from]).some(function (path) { return covers(p.path, path); });
        });
        const direct = found.filter(function (v) { return v.kind !== 'cycle'; });
        const cycles = found.length - direct.length;
        const errors = direct.filter(function (v) { return v.severity === 'error'; }).length;
        const warnings = direct.length - errors;
        const amber = warnings + cycles;
        const border = errors ? ' err' : warnings ? ' warn' : '';
        const hatch = cycles ? ' cyc' : '';
        const files = isGlob(p.path) || nodes.has(p.path);
        const summary = [errors ? errors + (errors === 1 ? ' error' : ' errors') : '', warnings ? warnings + (warnings === 1 ? ' warning' : ' warnings') : '',
          cycles ? 'in ' + (cycles === 1 ? 'a cycle' : cycles + ' cycles') : ''].filter(Boolean).join(', ');
        return '<button type="button" class="layer-box' + border + hatch + '"' +
          ' data-layer-path="' + esc(encodeURIComponent(p.path)) + '"' + (files ? '' : ' disabled') +
          ' title="' + esc(p.path + (p.responsibility ? ': ' + p.responsibility : '') + (files ? (summary ? '; ' + summary : '') : '; no files yet')) + '">' +
          '<b>' + esc(p.path).replace(/\//g, '/<wbr>') + '</b>' + (p.responsibility ? '<span class="responsibility">' + esc(p.responsibility) + '</span>' : '') +
          (found.length ? '<span class="tags">' + (errors ? '<span class="tag error">' + errors + '</span>' : '') +
            (amber ? '<span class="tag warn">' + amber + '</span>' : '') + '</span>' : '') + '</button>';
      }).join('');
      const siblings = l.paths.length > 1;
      return '<li class="layer-row' + (siblings ? ' siblings' : '') + '" title="Layer ' + l.layer + '" style="--tint:' + Math.round(6 + 22 * i / last) + '%">' +
        '<div class="layer-boxes">' + boxes + (siblings ? '<span class="sibling-note">Independent of each other</span>' : '') + '</div></li>';
    }).join('');
  }

  /** @param {string} pattern */
  function isGlob(pattern) { return /[*?[{]/.test(pattern); }

  /**
   * Whether a declared path, or glob, covers a path: the same path, one below it, or a match of the glob. Globs here
   * use `*` within a folder and `**` across folders, as in architecture files.
   * @param {string} pattern @param {string} path
   */
  function covers(pattern, path) {
    return isGlob(pattern) ? new RegExp('^' + globSource(pattern) + '(/.*)?$').test(path) : containsPath(pattern, path);
  }

  /** The paths in the matrix a glob matches itself, not those below them. @param {string} pattern */
  function globMatches(pattern) {
    const exact = new RegExp('^' + globSource(pattern) + '$');
    return Array.from(nodes.keys()).filter(function (path) { return exact.test(path); });
  }

  /** @param {string} pattern */
  function globSource(pattern) {
    return pattern.split('**').map(function (part) {
      return part.split('*').map(function (s) { return s.replace(/[.+?^${}()|[\]\\]/g, '\\$&'); }).join('[^/]*');
    }).join('.*');
  }

  /**
   * Selects a glob from the layers: opens the folders around its matches, so each shows as its own row and column, and
   * scrolls the first into view. @param {string} pattern
   */
  function selectGlob(pattern) {
    filterInput.value = '';
    const matches = globMatches(pattern);
    matches.forEach(function (path) {
      for (let i = path.indexOf('/'); i !== -1; i = path.indexOf('/', i + 1)) expanded.set(path.slice(0, i), true);
    });
    saveExpansion();
    selected = { glob: pattern };
    render();
    if (matches.length) matrix.querySelector('tbody tr[data-row="' + visibleIndex(matches[0]) + '"] th')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  /**
   * Marks the rows and columns of what a glob from the layers matches, and says in Details what that is, each match
   * a link to its own dependencies. @param {string} pattern
   */
  function showGlob(pattern) {
    const declared = dsm.layers.flatMap(function (l) { return l.paths; }).find(function (p) { return p.path === pattern; });
    if (!declared) {
      selected = null;
      clearSelectionHighlight();
      detail.innerHTML = '<h2>Details</h2><p class="muted">Select a file, cell or violation.</p>';
      return;
    }
    selected = { glob: pattern };
    const matches = globMatches(pattern);
    clearSelectionHighlight();
    matches.forEach(function (path) {
      const i = visibleIndex(path);
      if (i < 0) return;
      matrix.querySelector('tr[data-row="' + i + '"]')?.classList.add('sel-row');
      matrix.querySelectorAll('[data-col="' + i + '"]').forEach(function (el) { el.classList.add('sel-col'); });
    });
    const links = matches.map(function (path) {
      return '<button type="button" class="file-link" data-file="' + esc(encodeURIComponent(path)) + '" title="Show dependencies for ' +
        esc(path) + '">' + esc(path) + '</button>';
    });
    detail.innerHTML = '<h2>Details</h2><p><b>' + esc(pattern) + '</b></p>' +
      (declared.responsibility ? '<p class="responsibility">' + esc(declared.responsibility) + '</p>' : '') +
      '<p>' + (links.length ? 'Matches ' + links.join(', ') : 'Matches no paths yet.') + '</p>';
  }

  /**
   * What the declared path a file or folder sits in is responsible for, or nothing when no enclosing path has one.
   * @param {string} path
   */
  function responsibilityLine(path) {
    for (let owner = path; owner; owner = owner.slice(0, Math.max(0, owner.lastIndexOf('/')))) {
      const responsibility = nodes.get(owner)?.responsibility;
      if (responsibility) return '<p class="responsibility">' + (owner === path ? '' : 'In ' + esc(owner) + ': ') + esc(responsibility) + '</p>';
    }
    return '';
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

  /** @param {string} path @param {boolean} [mark] keep a file's row and column marked, as a folder's are */
  function showPath(path, mark) {
    selected = mark ? { path: path, mark: true } : { path: path };
    const isFolder = nodes.get(path)?.kind === 'folder';
    if (isFolder || mark) highlightSelection(path, path);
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
    detail.innerHTML = '<h2 tabindex="-1">Dependencies</h2><p><b>' + esc(path) + '</b></p>' + responsibilityLine(path) +
      '<h3>Imports</h3>' + (outgoing.length ? edgeList(outgoing) : '<p class="muted">No imports.</p>') +
      '<h3>Imported by</h3>' + (incoming.length ? edgeList(incoming) : '<p class="muted">No files import this ' + (isFolder ? 'folder' : 'file') + '.</p>');
  }

  /** @param {string} from @param {string} to */
  function showPair(from, to) {
    selected = { from: from, to: to };
    highlightSelection(from, to);
    const cell = shown.get(cellKey(from, to)) ?? cells.get(cellKey(from, to));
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
    const violations = errorsFirst(dsm.violations).filter(function (v) {
      return v.edges.some(function (edge) { return matchesPair(edge.from, edge.to); });
    });
    violations.forEach(function (v) {
      h += '<p>' + violationLabel(v) + (v.reason ? '<br><span class="reason">' + esc(v.reason) + '</span>' : '') +
        '<br><span class="fix">' + esc(v.fix) + '</span></p>';
    });
    if (cell?.cyclic) h += cycleExplanation(cell); // below the errors, as the cycles are
    detail.innerHTML = h + edgeList(edges);
    requestUses();
  }

  /**
   * The violations by severity: errors, then cycle errors, then warnings, then cycle warnings; otherwise in their order.
   * @param {Violation[]} list
   */
  function errorsFirst(list) {
    /** @param {Violation} v */
    const rank = function (v) { return (v.severity === 'error' ? 0 : 2) + (v.kind === 'cycle' ? 1 : 0); };
    return list.slice().sort(function (a, b) { return rank(a) - rank(b); });
  }

  /** @param {string} path */
  function baseName(path) { return path.slice(path.lastIndexOf('/') + 1); }

  /**
   * Why a cell is in a sibling cycle, and whether its imports are the ones to remove; for a cell between paths that are
   * not siblings, only that some of its imports are in one. @param {DsmCell & { derived?: true }} cell
   */
  function cycleExplanation(cell) {
    const tag = '<p><span class="tag warn">cycle</span>';
    if (cell.derived) return tag + 'Some of these imports are in a dependency cycle: open their folders to see where it closes.</p>';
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
    if (button.dataset.file !== undefined || button.dataset.pair !== undefined) openTab('overview');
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
  $('layers').addEventListener('click', function (e) {
    const box = closest(e, 'button[data-layer-path]');
    if (!box) return;
    const path = decodeURIComponent(box.dataset.layerPath || '');
    if (!isGlob(path)) return selectPath(path, true);
    selectGlob(path);
  });
  $('violations').addEventListener('click', function (e) {
    const button = closest(e, 'button[data-violation]');
    if (!button) return;
    showViolation(Number(button.dataset.violation));
    matrix.querySelector('td.sel')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    openTab('overview');
    detail.scrollIntoView({ block: 'nearest' });
  });
  const tabs = /** @type {HTMLButtonElement[]} */ (Array.from(document.querySelectorAll('#sidebar [role="tab"]')));
  /**
   * Shows one sidebar tab: the layers and details (`overview`), or the violations. Only what the user does opens a
   * tab; live updates leave the open one as it is.
   * @param {string} name @param {boolean} [focus]
   */
  function openTab(name, focus) {
    tabs.forEach(function (tab) {
      const open = tab.id === 'tab-' + name;
      tab.setAttribute('aria-selected', String(open));
      tab.tabIndex = open ? 0 : -1;
      $(/** @type {string} */ (tab.getAttribute('aria-controls'))).hidden = !open;
      if (open && focus) tab.focus();
    });
  }
  $('sidebar').querySelector('[role="tablist"]')?.addEventListener('click', function (e) {
    const tab = closest(e, '[role="tab"]');
    if (tab) openTab(tab.id.slice('tab-'.length));
  });
  $('sidebar').querySelector('[role="tablist"]')?.addEventListener('keydown', function (e) {
    const key = /** @type {KeyboardEvent} */ (e).key;
    const at = tabs.findIndex(function (tab) { return tab.getAttribute('aria-selected') === 'true'; });
    const next = key === 'ArrowRight' ? at + 1 : key === 'ArrowLeft' ? at - 1 : key === 'Home' ? 0 : key === 'End' ? tabs.length - 1 : null;
    if (next === null) return;
    e.preventDefault();
    openTab(tabs[(next + tabs.length) % tabs.length].id.slice('tab-'.length), true);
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
    window.livePage.on('select', function (/** @type {string} */ path) { reveal(path); openTab('overview'); });
  }
})();
