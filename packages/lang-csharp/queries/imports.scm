; C#: the namespaces a file declares (block and file-scoped), and its using directives
; (plain, static, alias and global).
(namespace_declaration name: (_) @declares.name)
(file_scoped_namespace_declaration name: (_) @declares.name)
(using_directive) @import.stmt
