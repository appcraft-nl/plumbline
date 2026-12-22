// @ts-check
// The matrix's cells for the paths in view. The core gives a cell for each pair of siblings; between any other two
// paths in view (say a file deep in one folder and a closed folder elsewhere) this builds one from the imports behind
// the core's cells, so an open folder shows which of its paths the imports, errors and cycles of its row belong to.
/** @import { Dsm, DsmCell, DsmEdge } from '@plumbline/core' */
/** @typedef {DsmCell & { derived?: true }} MatrixCell */

(function () {
  /** @param {string} path @param {string} file */
  function contains(path, file) { return file === path || file.startsWith(path + '/'); }

  /** The target of the import that started a forwarded dependency. @param {DsmEdge & { via?: string[] }} edge */
  function importTarget(edge) { return edge.via?.[0] ?? edge.to; }

  /** @param {DsmEdge} edge */
  function edgeKey(edge) { return JSON.stringify([edge.from, importTarget(edge), edge.line]); }

  /** @param {DsmEdge} edge */
  function statementKey(edge) { return JSON.stringify([edge.from, edge.line, edge.specifier ?? edge.to]); }

  /**
   * The cells between the paths in view: the core's sibling cells as they are, and one for every other pair with
   * imports between them, where neither path contains the other. A built cell counts those imports, is an error or a
   * warning when one of them is, and is cyclic when one of them is in a sibling cycle at any level.
   * @param {Dsm} dsm @param {string[]} paths the paths in view
   * @param {(from: string, to: string) => string} key how the matrix keys a cell
   * @returns {Map<string, MatrixCell>}
   */
  function cellsInView(dsm, paths, key) {
    const shown = new Set(paths);
    /** @type {Map<string, Dsm['violations'][number]['severity']>} */
    const severity = new Map();
    dsm.violations.forEach(function (v) {
      v.edges.forEach(function (edge) {
        const k = edgeKey(edge);
        if (severity.get(k) !== 'error') severity.set(k, v.severity);
      });
    });
    /** The paths in view that hold a file: it, and the open folders above it. @param {string} file */
    function inView(file) {
      /** @type {string[]} */
      const found = [];
      for (let path = file; path; path = path.slice(0, Math.max(0, path.lastIndexOf('/')))) if (shown.has(path)) found.push(path);
      return found;
    }
    /** @type {Map<string, MatrixCell>} */
    const result = new Map();
    /** @type {Map<string, Set<string>>} */
    const statements = new Map();
    dsm.cells.forEach(function (cell) {
      if (shown.has(cell.from) && shown.has(cell.to)) result.set(key(cell.from, cell.to), cell);
    });
    dsm.cells.forEach(function (sibling) {
      sibling.edges.forEach(function (edge) {
        const tos = inView(edge.to);
        inView(edge.from).forEach(function (from) {
          tos.forEach(function (to) {
            if (contains(from, to) || contains(to, from)) return;
            const k = key(from, to);
            let cell = result.get(k);
            if (cell && !cell.derived) return;
            if (!cell) result.set(k, (cell = { from: from, to: to, weight: 0, edges: [], derived: true }));
            let imports = statements.get(k);
            if (!imports) statements.set(k, imports = new Set());
            imports.add(statementKey(edge));
            cell.weight = imports.size;
            cell.edges.push(edge);
            const level = severity.get(edgeKey(edge));
            if (level === 'error' || (level && !cell.violation)) cell.violation = level;
            if (sibling.cyclic) cell.cyclic = true;
          });
        });
      });
    });
    return result;
  }

  window.matrixCells = cellsInView;
  window.matrixImportTarget = importTarget;
  window.matrixEdgeKey = edgeKey;
  window.matrixStatementKey = statementKey;
})();
