; Ruby: require, require_relative, load and autoload of a literal path, and constant references
; (`Order`, `Billing::Invoice`, `::Order`), which Rails and Zeitwerk load without any require.
((call !receiver method: (identifier) @import.method arguments: (argument_list)) @import.call
  (#match? @import.method "^(require|require_relative|load|autoload)$"))
(constant) @import.constant
(scope_resolution) @import.constant
