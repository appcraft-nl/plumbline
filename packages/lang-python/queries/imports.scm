; Python imports: import a.b, import a.b as c, from x import y (relative too).
(import_statement name: (dotted_name) @import.module)
(import_statement name: (aliased_import name: (dotted_name) @import.module))
(import_from_statement module_name: (_) @import.from) @import.stmt
