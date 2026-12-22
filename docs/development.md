# Development

Requires Node.js 22.12+ (22.x), 24.x, or 26+ and pnpm. From the repository root:

```sh
pnpm install
pnpm test          # builds, then runs vitest
pnpm check:self    # Plumbline checks its own architecture
```

The VS Code extension lives in `packages/vscode` and ships unbundled, so the language plugins find their grammars and
queries as they do in the CLI:

```sh
pnpm build
pnpm --filter plumbline-vscode package    # packages/vscode/build/plumbline-vscode-<version>.vsix
pnpm --filter plumbline-vscode test:vsix  # installs it in a separate VS Code and scans examples/ts-shop
```

To install the built VSIX locally, run:

```sh
code --install-extension packages/vscode/build/plumbline-vscode-0.1.0.vsix
```

Use the filename matching the extension version. `test:vsix` downloads the lowest VS Code the extension supports, unless `VSCODE_EXECUTABLE` names one.

## Roadmap

- Team tier: history and trends, PR comments, multi-repo views.
- Pass-through re-exports in more languages: Python `__init__.py` files that only re-export (`from .x import *`), Rust `pub use`.
