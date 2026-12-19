# Plumbline for VS Code

The live dependency structure matrix of [Plumbline](../../README.md) inside VS Code, for every folder with an
`architecture.yml`.

- **Plumbline: Show Dependency Matrix** opens the matrix of a project root beside the editor. It follows every change,
  reveals the active editor's file, and its pencil buttons open files, at the import's line where there is one.
- "by uses" weighs cells by references instead of imports, counted by the installed language extensions (see
  "Known limits" in the main README).
- Violations appear in the Problems panel, on the import that causes them; for a cycle, on the imports to remove.
  Look-alikes (a name imported from a possible copy of a file the importer may not use) appear as warnings there too.
- Agents in VS Code get the Plumbline MCP server for each root, with no `.mcp.json`.

## Build and install

```sh
pnpm build
pnpm --filter plumbline-vscode package      # writes packages/vscode/build/plumbline-vscode-<version>.vsix
code --install-extension packages/vscode/build/plumbline-vscode-0.1.0.vsix
```
