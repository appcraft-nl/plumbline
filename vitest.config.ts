import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { include: ['packages/*/test/**/*.test.ts', '.claude/hooks/*.test.ts'], testTimeout: 20000 } });
