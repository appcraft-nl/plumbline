import { describe, expect, it } from 'vitest';
import { CONFIG_GLOB, pickRoots } from '../src/roots.js';

describe('pickRoots', () => {
  it('makes a workspace folder with its own architecture file one root, whatever is nested in it', () => {
    expect(pickRoots(['/repo'], ['/repo/architecture.yml', '/repo/examples/shop/architecture.yml'])).toEqual(['/repo']);
  });

  it('gives a folder without one a root per nested architecture file, outermost first', () => {
    const files = ['/mono/b/plumbline.yaml', '/mono/a/architecture.yml', '/mono/a/sub/architecture.yml'];
    expect(pickRoots(['/mono'], files)).toEqual(['/mono/a', '/mono/b']);
  });

  it('ignores architecture files outside the workspace folders, and folders without any', () => {
    expect(pickRoots(['/one', '/two'], ['/one/architecture.yml', '/elsewhere/architecture.yml'])).toEqual(['/one']);
    expect(pickRoots(['/one'], [])).toEqual([]);
  });

  it('does not treat a sibling with a longer name as nested', () => {
    expect(pickRoots(['/w'], ['/w/app/architecture.yml', '/w/app2/architecture.yml'])).toEqual(['/w/app', '/w/app2']);
  });

  it('matches every architecture file name', () => {
    expect(CONFIG_GLOB).toBe('**/{architecture.yml,architecture.yaml,plumbline.yml,plumbline.yaml}');
  });
});
