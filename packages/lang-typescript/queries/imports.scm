; Imports in JavaScript and TypeScript: import/export ... from, require(), import(). Re-exports are @import.reexport.
(import_statement source: (string (string_fragment) @import.source))
(export_statement source: (string (string_fragment) @import.reexport))
(call_expression
  function: (identifier) @_fn
  arguments: (arguments . (string (string_fragment) @import.source))
  (#eq? @_fn "require"))
(call_expression
  function: (import)
  arguments: (arguments . (string (string_fragment) @import.source)))
