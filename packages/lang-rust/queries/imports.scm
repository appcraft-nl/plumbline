; Rust: use declarations, out-of-line module declarations (`mod foo;`), and paths in code that start at
; crate, self or super (`crate::a::b()`); toImports keeps the outermost path and skips those in a use.
(use_declaration argument: (_) @import.use) @import.stmt
(mod_item !body name: (identifier) @import.mod) @import.stmt
(scoped_identifier path: [(crate) (self) (super)]) @import.path
(scoped_type_identifier path: [(crate) (self) (super)]) @import.path
