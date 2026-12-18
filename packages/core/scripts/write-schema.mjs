// Writes architecture.schema.json from the built config schema (`pnpm schema`); a test checks it is current.
import { writeFileSync } from 'node:fs';
import { architectureJsonSchema } from '../dist/index.js';

writeFileSync(new URL('../architecture.schema.json', import.meta.url), JSON.stringify(architectureJsonSchema(), null, 2) + '\n');
