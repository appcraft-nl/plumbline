; PHP: the namespaces a file declares; use clauses (class, function, const, grouped); fully qualified names
; in code (`new \App\Mailer`); and require/include of a literal path.
(namespace_definition name: (namespace_name) @declares.name)
(namespace_use_clause) @import.use
(qualified_name) @import.qualified
[(require_expression) (require_once_expression) (include_expression) (include_once_expression)] @import.include
