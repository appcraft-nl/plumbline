// @ts-check
// What the Details panel says about a selection: a file or folder, a cell, a glob from the layers or a violation.
// Each builds the panel's HTML from the matrix as it is now; client.js keeps what is selected, marks it in the matrix
// and puts the HTML in the page.
/** @import { DsmCell, Violation } from '@plumbline/core' */

(function () {
  /** @param {DetailsPage} page @returns {Details} */
  window.matrixDetails = function (page) {
    const esc = page.esc;

    /**
     * What the declared path a file or folder sits in is responsible for, or nothing when no enclosing path has one.
     * @param {string} path
     */
    function responsibilityLine(path) {
      const nodes = page.state().nodes;
      for (let owner = path; owner; owner = owner.slice(0, Math.max(0, owner.lastIndexOf('/')))) {
        const responsibility = nodes.get(owner)?.responsibility;
        if (responsibility) return '<p class="responsibility">' + (owner === path ? '' : 'In ' + esc(owner) + ': ') + esc(responsibility) + '</p>';
      }
      return '';
    }

    /** @param {Violation} v */
    function violationLabel(v) {
      return '<span class="tag ' + v.severity + '">' + v.severity + '</span>' + esc(v.message);
    }

    /** @param {DsmCell['edges']} edges */
    function edgeList(edges) {
      return '<ul class="edges">' + edges.map(function (e) {
        return '<li>' + page.fileLabel(e.from, e.from + ':' + e.line, undefined, e.line) + ' <span class="arrow">→</span> ' + page.fileLabel(e.to, e.to) + '</li>';
      }).join('') + '</ul>';
    }

    /** @param {string} path @param {string} file */
    function containsPath(path, file) {
      return file === path || file.startsWith(path + '/');
    }

    /**
     * The imports that leave a selection, enter it, and, where it is several paths, go from one of them to another.
     * @param {(file: string) => boolean} inside
     * @param {(source: string, target: string) => boolean} [crosses] an import inside the selection that joins two of its paths
     */
    function splitEdges(inside, crosses) {
      /** @type {{ outgoing: DsmCell['edges'], incoming: DsmCell['edges'], between: DsmCell['edges'] }} */
      const split = { outgoing: [], incoming: [], between: [] };
      for (const cell of page.state().dsm.cells) {
        for (const edge of cell.edges) {
          const sourceInside = inside(edge.from);
          const targetInside = inside(edge.to);
          if (sourceInside && !targetInside) split.outgoing.push(edge);
          else if (targetInside && !sourceInside) split.incoming.push(edge);
          else if (sourceInside && crosses?.(edge.from, edge.to)) split.between.push(edge);
        }
      }
      return split;
    }

    /** @param {{ outgoing: DsmCell['edges'], incoming: DsmCell['edges'] }} split @param {string} what */
    function dependencyLists(split, what) {
      return '<h3>Imports</h3>' + (split.outgoing.length ? edgeList(split.outgoing) : '<p class="muted">No imports.</p>') +
        '<h3>Imported by</h3>' + (split.incoming.length ? edgeList(split.incoming) : '<p class="muted">No files import ' + what + '.</p>');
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
      const cells = page.state().cells;
      /** @type {string[]} */
      const breaks = [];
      cell.loop.forEach(function (from, i) {
        const to = /** @type {string[]} */ (cell.loop)[i + 1];
        if (to !== undefined && cells.get(page.cellKey(from, to))?.breaksCycle) {
          breaks.push('<button type="button" class="file-link" data-from="' + esc(encodeURIComponent(from)) + '" data-to="' +
            esc(encodeURIComponent(to)) + '">' + esc(baseName(from)) + ' → ' + esc(baseName(to)) + '</button>');
        }
      });
      return tag + 'This import is in the loop ' + loop + '.' +
        (breaks.length ? ' It can stay: remove ' + breaks.join(' and ') + ' to break the cycle.' : '') + '</p>';
    }

    /**
     * Violations as links to their own details, as the sidebar lists them. @param {Violation[]} violations
     */
    function violationLinks(violations) {
      const all = page.state().dsm.violations;
      return '<h3>Violations</h3>' + (violations.length ? '<ul class="vlist">' + errorsFirst(violations).map(function (v) {
        return '<li><button type="button" data-violation="' + all.indexOf(v) + '">' + violationLabel(v) + '</button></li>';
      }).join('') + '</ul>' : '<p class="muted">No violations.</p>');
    }

    /** @param {string} path */
    function path(path) {
      const isFolder = page.state().nodes.get(path)?.kind === 'folder';
      const split = splitEdges(function (file) { return containsPath(path, file); });
      return '<h2 tabindex="-1">Dependencies</h2><p><b>' + esc(path) + '</b></p>' + responsibilityLine(path) +
        dependencyLists(split, 'this ' + (isFolder ? 'folder' : 'file'));
    }

    /** @param {string} from @param {string} to */
    function pair(from, to) {
      const { dsm, nodes, cells, shown, weightKind } = page.state();
      const cell = shown.get(page.cellKey(from, to)) ?? cells.get(page.cellKey(from, to));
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
        const fromLabel = fromFile ? page.fileLabel(from, from) : esc(from);
        const toLabel = toFile ? page.fileLabel(to, to) : esc(to);
        h += '<p><b>' + fromLabel + '</b> → <b>' + toLabel + '</b></p>';
      }
      if (!edges.length) return { html: h + '<p>No imports.</p>', hasImports: false };
      if (cell) h += '<p>' + cell.weight + (cell.weight === 1 ? ' import' : ' imports') + (weightKind === 'uses' ? ', ' + page.usesText(cell) : '') + '</p>';
      const violations = errorsFirst(dsm.violations).filter(function (v) {
        return v.edges.some(function (edge) { return matchesPair(edge.from, edge.to); });
      });
      violations.forEach(function (v) {
        h += '<p>' + violationLabel(v) + (v.reason ? '<br><span class="reason">' + esc(v.reason) + '</span>' : '') +
          '<br><span class="fix">' + esc(v.fix) + '</span></p>';
      });
      if (cell?.cyclic) h += cycleExplanation(cell); // below the errors, as the cycles are
      return { html: h + edgeList(edges), hasImports: true };
    }

    /**
     * What a glob from the layers is for and matches, each match a link to its own dependencies; the violations in its
     * matches, errors first, each a link to its own details; and the imports of all its matches. Null when the layers
     * do not declare it. @param {string} pattern @param {string[]} matches @param {Violation[]} violations
     */
    function glob(pattern, matches, violations) {
      const declared = page.state().dsm.layers.flatMap(function (l) { return l.paths; }).find(function (p) { return p.path === pattern; });
      if (!declared) return null;
      const links = matches.map(function (path) {
        return '<button type="button" class="file-link" data-file="' + esc(encodeURIComponent(path)) + '" title="Show dependencies for ' +
          esc(path) + '">' + esc(path) + '</button>';
      });
      const split = splitEdges(function (file) {
        return matches.some(function (path) { return containsPath(path, file); });
      }, function (source, target) {
        return matches.some(function (path) { return containsPath(path, source) && !containsPath(path, target); });
      });
      return '<h2>Details</h2><p><b>' + esc(pattern) + '</b></p>' +
        (declared.responsibility ? '<p class="responsibility">' + esc(declared.responsibility) + '</p>' : '') +
        '<p>' + (links.length ? 'Matches ' + links.join(', ') : 'Matches no paths yet.') + '</p>' +
        (links.length ? violationLinks(violations) + dependencyLists(split, 'these paths') +
          (split.between.length ? '<h3>Between matches</h3>' + edgeList(split.between) : '') : '');
    }

    /** @param {Violation} v */
    function violation(v) {
      return '<h2>Details</h2><p>' + violationLabel(v) + '</p>' +
        (v.reason ? '<p class="reason">' + esc(v.reason) + '</p>' : '') + '<p class="fix">' + esc(v.fix) + '</p>' + edgeList(v.edges);
    }

    return { path: path, pair: pair, glob: glob, violation: violation, violationLabel: violationLabel, errorsFirst: errorsFirst, containsPath: containsPath };
  };
})();
