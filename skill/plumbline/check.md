# Check report

When the user invokes the skill with `check`, report the violations and how to fix them without changing any files.
A path after `check` limits the report to violations involving that file or folder.

1. Run `check_rules` (with `onlyPath` for a path), or `plumbline check --format json` and filter its violations by
   their imports. Without an architecture file only cycles are checked: say so and suggest `init`.
2. If nothing is wrong, reply in one line with the number of files checked.
3. Otherwise start with one line: errors, warnings and files checked. Then give one section per violation, errors first,
   each with:
   - **Problem**: which rule or layer order it breaks, and the rule's `reason` when it has one.
   - **Evidence**: the offending imports as `file:line`. For a cycle, give its `loop` and only the `breakAt` imports.
   - **Fix**: when the violation has a `technique`, Plumbline chose it from the code: begin the fix with it
     (`move-types`, `move`, `demote`, `invert`, `escalate` or `split`) and follow its `fix`, which names the names,
     files and destination. Don't swap it for another technique. Make it concrete by reading the code: the interface
     to declare, who implements it and who passes it in. When `confidence` is `low`, do the check the `fix` names
     before proposing it.
     When the `technique` is `design-decision` (`confidence` `none`), propose no fix: say it is a design decision,
     give the reason from its `fix`, and ask the user how the two paths should depend on each other. Never propose a
     merge of the two.
     Without a `technique` there were no imports to go by: start from the `fix` and read the importing and imported
     code. Move code down only when it is pure: code that does I/O (logging, persistence, network) is inverted, not
     moved. When that is unclear or a deliberate design choice, say so rather than guessing.
     Never propose what its `avoid` list names (a re-export or copy in an allowed path, an edit of `architecture.yml`).
   - **Origin**, when marked: `introduced` (uncommitted changes added it, with the imports in `introducedImports`)
     or `existing` (there at the last commit; it may be deliberate, so it is for the user to decide).
   A cycle with `causedBy` gets no section or fix of its own: report it in the section of the error it names, as
   something fixing that error also breaks, and keep the cycle's other imports, which its `fix` names as allowed.
   Report `lookalikes` as warnings in the same way: the copy, the original, and the imports of the copy.
4. End with the `unlisted` folders (in no layer, so not checked; suggest a layer and a responsibility for each) and any
   redundant-rule `hints`, then offer to apply the fixes. Do not edit code or `architecture.yml` in this mode.

Write it so a person can review it and another agent can act on it as is.
