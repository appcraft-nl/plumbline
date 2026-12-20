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
   - **Fix**: start from the violation's `fix`. Make it concrete by reading the importing and imported code: name the
     function, type or constant to move and its destination, or the interface to declare, who implements it and who
     passes it in. Propose moving code down only when it is pure: code that does I/O (logging, persistence, network)
     is inverted, not moved.
     When the fix is unclear or a deliberate design choice, say so rather than guessing. Never propose what its
     `avoid` list names (a re-export or copy in an allowed path, an edit of `architecture.yml`).
   - **Origin**, when marked: `introduced` (uncommitted changes added it, with the imports in `introducedImports`)
     or `existing` (there at the last commit; it may be deliberate, so it is for the user to decide).
   A cycle with `causedBy` gets no section or fix of its own: report it in the section of the error it names, as
   something fixing that error also breaks, and keep the cycle's other imports, which its `fix` names as allowed.
   Report `lookalikes` as warnings in the same way: the copy, the original, and the imports of the copy.
4. End with any redundant-rule `hints`, then offer to apply the fixes. Do not edit code or `architecture.yml` in this mode.

Write it so a person can review it and another agent can act on it as is.
