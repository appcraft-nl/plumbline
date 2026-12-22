# How Plumbline works

```
packages/
  core/             parse (web-tree-sitter, WASM) → resolve → module graph → DSM, cycles, rules, watcher
  lang-typescript/  .ts .tsx .mts .cts .js .jsx .mjs .cjs: import/export/require/import(), tsconfig paths, workspace packages
  lang-python/      .py .pyi: import / from-import, relative imports, src/ and lib/ layouts, submodules imported by name
  lang-go/          .go: go.mod module path → package files
  lang-java/        .java: package declarations → type files; on-demand, static and nested-type imports
  lang-csharp/      .cs: namespace declarations (block, file-scoped, nested) → files; static, alias and global usings
  lang-rust/        .rs: mod declarations, use trees, crate::/self::/super:: paths in code, Cargo workspace crates
  lang-php/         .php: use clauses via composer.json PSR-4 or namespace declarations, \Qualified\Names, includes
  lang-ruby/        .rb .rake: require/require_relative/autoload, constants → files by Zeitwerk naming (app/*, lib)
  viz/              DSM → self-contained HTML (page/: the page's HTML, CSS and scripts, inlined)
  mcp/              MCP server over a live project
  cli/              the plumbline command; wires the languages together (live/: the watch server)
  vscode/           VS Code extension; live matrix, diagnostics, symbol references and MCP server
skill/plumbline/    agent skill
examples/           ts-shop, js-shop, python-shop, go-shop, java-shop, csharp-shop, rust-shop, php-shop,
                    ruby-shop, rails-shop; ts-refactor and ts-placement for the evals
```

- **Language independence.** A language plugin supplies tree-sitter queries (`queries/imports.scm`), a resolver, test globs and a list of config files
  (`LanguagePlugin` in `packages/core/src/language.ts`). Where an import names a package or namespace rather than a
  file (Java, C#), the query also captures what each file declares, and the resolver looks the name up. The shared
  engine runs in Node.js with WASM grammars. Plugins can supply `fileFacts(root)` to collect optional file metadata
  in one call: pass-through status, own exports, type-only exports, exports used locally and globals that do I/O. When this hook is
  present it takes precedence over the legacy `passThrough`, `exports`, `types` and `localUses` callbacks;
  plugins that only implement the legacy hooks continue to work. Return plain serializable values because the
  parser releases the syntax tree after collecting facts. The parser collects imports and declarations from
  queries and stores the combined result in the parse cache.
- **Matrix.** Columns depend on rows. Weighted cells count distinct import statements between sibling paths.
  Expand folders from either axis to reveal files and subfolders. The top level starts open, single-child folder
  chains expand together, and the browser remembers your folder choices per project. Siblings are ordered by layer,
  then by dependency order. Filter paths or hide weights to focus the view.
- **Details.** Select any off-diagonal cell, including across folders, to inspect imports and their file and line
  evidence. Select a file, or the diagonal cell of any file or folder, to see its incoming and outgoing dependencies;
  a folder also shows how many imports stay inside it. Follow file links in the details panel to go further:
  the matrix unfolds to the file and marks it.
  Cell selections highlight their row and column and follow visible ancestors when folders collapse. The sidebar is
  resizable. Red cells show errors, and amber borders identify warnings and sibling cycles. A cell in a
  cycle shows the loop it is part of and whether its imports are the ones to remove: those that point against the
  layers first, otherwise those with the fewest imports. `plumbline check` and `find_cycles` name the same imports.
- **Live page.** `plumbline watch` serves the matrix from a small local server (`packages/cli/src/live/`, with the
  page's side in `packages/viz/page/live.js`): background start, one server per root, updates pushed over server-sent
  events, takeover of the port when a newer server replaces it, idle shutdown. A background server restarts itself
  after a rebuild of Plumbline (its version includes a hash of the built packages), and open pages reload. In the
  live view, file labels have an action to open the source file in its default desktop application.
- **Incremental.** Each file's imports are cached with a content hash. A changed file is re-parsed and its imports
  re-resolved. Adding or deleting a file re-resolves all imports, since it can change what other imports point to.
  Changes to `architecture.yml`, `tsconfig.json`, `go.mod`, `Cargo.toml`, `composer.json` and similar files refresh
  resolution and may change which source files are scanned. A file that changes the package or namespace it
  declares re-resolves all imports too. Existing unchanged files reuse their parsed imports.
  Watch events are debounced (150 ms) so a `git checkout` becomes one batch.

## Known limits

Tree-sitter sees syntax only: dependency injection, reflection and string-built imports are invisible. Outside
TypeScript and JavaScript, re-exports through barrel files count as a dependency on the barrel. Imports that cannot be resolved to scanned
project files are counted as external, including missing imports and third-party packages. The fix chosen for a
violation finds I/O by imports, and in TypeScript and JavaScript by network and storage globals (`fetch`, `WebSocket`,
`localStorage`…) too; `console`, the clock and built-ins of other languages (Python's `open`) are not seen. Types and the
names a file uses itself are known for TypeScript and JavaScript only: in other languages a fix that moves code has
`low` confidence and says what to check first. Per language:

- **Go**: a package import resolves to the scanned source files in that package.
- **Java**: an import resolves to the file named after the type. Types used from their own package need no import,
  so they show no edge.
- **C#**: a `using` of a namespace depends on every file that declares it. Names written out in full without a
  `using` are not seen.
- **Rust**: paths in code count only when they start at `crate`, `self` or `super`. Imports in `#[cfg(test)]`
  modules are skipped.
- **PHP**: names count when imported with `use` or written fully qualified (`\App\Mailer`). Relative names and
  dynamic includes are not seen.
- **Ruby**: constants resolve by file naming under `app/*` and `lib/`, so Rails apps need no `require`. Constants
  that match no project file (Rails, gems) are not counted as external. Code loaded under other names (custom
  inflections, `const_get`) is not seen.

**Uses in VS Code.** The extension's matrix can weigh cells by uses instead of imports: how often the importing files
refer to the symbols the imported files declare, not counting the import itself. The language servers of the
installed VS Code extensions count them, so Plumbline stays syntax-only everywhere else. A cell with no language
server data is hatched and still counts its imports. Uses miss what the language server misses:

- A language without an installed extension has no data. The first file of a language waits up to 5 seconds for its
  extension to start.
- A language server that is still loading the project answers with partial results, which look like few or no uses:
  TypeScript for the first seconds, Java (Red Hat's extension, Maven) until its project import is done. Counts are
  redone after each change, and when "by uses" is picked again.
- References the language server can't link are not counted, such as a CommonJS `require` of a TypeScript file.
- In an import over several lines, the names on lines other than the specifier's count as uses.

## Stability

Plumbline is at 0.x. Until 1.0, the JSON that `plumbline scan --json` prints and the responses of the MCP tools are not a
stable format: their shape can change in any release, without a deprecation period. The `architecture.yml` format and
the CLI commands and options are kept compatible where possible.
