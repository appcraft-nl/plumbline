# Plumbline for VS Code

The live dependency structure matrix of [Plumbline](../../README.md) inside VS Code, for every folder with an
`architecture.yml`.

- **Plumbline: Show Dependency Matrix** opens the matrix of a project root.

## Build and install

```sh
pnpm build
pnpm --filter plumbline-vscode package      # writes packages/vscode/build/plumbline-vscode-<version>.vsix
code --install-extension packages/vscode/build/plumbline-vscode-0.1.0.vsix
```
