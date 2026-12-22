import { describe, expect, it } from 'vitest';
import { parseConfig, unlistedFolders } from '../src/index.js';

const layers = `layers:
  - path: src/app
    responsibility: Use cases.
  - siblings:
      - path: src/domain/rooms
        responsibility: Rooms.
      - path: src/domain/rota.ts
        responsibility: The rota.
`;
const unlisted = (files: string[], text = layers) => unlistedFolders(files, parseConfig(text));

describe('source folders no layer names', () => {
  it('are each named once, by the topmost folder that holds no layer path', () => {
    expect(unlisted(['src/app/a.ts', 'src/domain/rooms/a.ts', 'src/domain/patients/a.ts', 'src/domain/patients/deep/b.ts', 'legacy/x/y.ts']))
      .toEqual(['legacy', 'src/domain/patients']);
  });

  it('leave out files beside the declared paths and at the top of the project', () => {
    expect(unlisted(['node.d.ts', 'src/index.ts', 'src/domain/shared.ts', 'src/domain/rota.ts'])).toEqual([]);
  });

  it('do not include what a rule applies to', () => {
    const rules = `${layers}rules:\n  - from: packages/lang-*\n    deny: src/app\n`;
    expect(unlisted(['packages/lang-go/a.ts', 'packages/other/a.ts'], rules)).toEqual(['packages/other']);
  });

  it('are not reported without layers, or when a layer covers the whole project', () => {
    expect(unlisted(['src/a.ts'], '')).toEqual([]);
    expect(unlisted(['src/a.ts'], 'layers:\n  - {path: ., responsibility: Everything.}\n')).toEqual([]);
  });
});
