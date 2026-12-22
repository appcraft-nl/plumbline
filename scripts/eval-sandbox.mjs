// Runs code an agent wrote, for eval-behaviour.mjs: reads { files, probes } from stdin (file path -> compiled CommonJS),
// calls the probes and prints what each returned and which I/O it asked for. Started with Node's permission model, so
// it has no files, child processes or workers, and each probe runs in a context of its own without `process`, `fetch` or
// `require`: of Node it gets a few pure modules, and recorders in place of files and sockets. That keeps careless code
// contained; it is no defence against code that sets out to escape.
import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { createContext, runInContext } from 'node:vm';

const PURE = { events: await import('node:events'), path: await import('node:path'), url: await import('node:url'), util: await import('node:util'), crypto: await import('node:crypto'), assert: await import('node:assert') };
const { files, probes } = JSON.parse(readFileSync(0, 'utf8'));

/** The sandbox cannot tell: a limit of this file, not a fault of the code it runs. Noted, since that code may catch it. */
let limit;
class Unsupported extends Error {
  constructor(what) {
    super(what);
    limit ??= what;
  }
}

async function runProbe({ entry, uses, source }) {
  const io = [];
  limit = undefined;
  const record = (kind, ...data) => { io.push([kind, ...data.map(String)]); };
  // Stand-ins by module. A function they lack is unsupported, not an error of the agent's code.
  const stub = (name, functions) => new Proxy(functions, {
    get: (own, key) => (key in own || typeof key === 'symbol' || key === '__esModule' ? own[key] : key === 'default' ? stub(name, functions) : () => { throw new Unsupported(`${name}.${String(key)}`); }),
  });
  const files$ = { existsSync: () => false, appendFileSync: (path, data) => record('write', path, data), writeFileSync: (path, data) => record('write', path, data) };
  const promises = { appendFile: async (path, data) => record('write', path, data), writeFile: async (path, data) => record('write', path, data) };
  const createConnection = (...args) => {
    const onConnect = args.find((a) => typeof a === 'function');
    const socket = { end: (data, done) => { if (data !== undefined) record('send', data); done?.(); return socket; }, write: (data) => { record('send', data); return true; }, on: () => socket, once: () => socket, destroy: () => socket };
    queueMicrotask(() => onConnect?.());
    return socket;
  };
  const builtins = {
    ...PURE, fs: stub('node:fs', { ...files$, promises: stub('node:fs/promises', promises) }), 'fs/promises': stub('node:fs/promises', promises),
    net: stub('node:net', { createConnection, connect: createConnection }),
  };
  const jsx = (type, props, ...children) => ({ type, props: { ...props, children }, children });
  const context = createContext({
    console: Object.fromEntries(['log', 'info', 'warn', 'error', 'debug'].map((level) => [level, (...args) => record('log', args.join(' '))])),
    setTimeout, clearTimeout, setImmediate, queueMicrotask, structuredClone, URL, URLSearchParams, TextEncoder, TextDecoder, performance, crypto, AbortController, EventTarget, Event,
    __jsx: jsx, __Fragment: ({ children }) => children,
  });

  const cache = new Map();
  const load = (path) => {
    if (cache.has(path)) return cache.get(path).exports;
    const module = { exports: {} };
    cache.set(path, module);
    const require = (spec) => {
      const name = spec.replace(/^node:/, '');
      if (Object.hasOwn(builtins, name)) return builtins[name];
      const base = spec.startsWith('@/') ? `src/${spec.slice(2)}` : spec.startsWith('.') ? posix.join(posix.dirname(path), spec) : undefined;
      const found = base && [base, `${base}.ts`, `${base}.tsx`, `${base}.js`, `${base}/index.ts`, base.replace(/\.js$/, '.ts')].find((p) => Object.hasOwn(files, p));
      if (!found) throw new Unsupported(`import of ${spec}`);
      return load(found);
    };
    runInContext(`(function (exports, require, module) {${files[path]}\n})`, context, { filename: path })(module.exports, require, module);
    return module.exports;
  };
  /** The text a component shows. */
  const text = (node) => {
    if (node === null || node === undefined || typeof node === 'boolean') return '';
    if (['string', 'number'].includes(typeof node)) return String(node);
    if (Array.isArray(node)) return node.map(text).join('');
    if (typeof node.type === 'function') return text(node.type(node.props));
    if (typeof node.type === 'string') return text(node.children);
    throw new Unsupported('a component this sandbox cannot render');
  };

  const answer = { entry };
  try {
    if (!Object.hasOwn(files, entry)) return { ...answer, missing: entry };
    const exports = load(entry);
    const functions = {};
    for (const use of uses) {
      const names = use.split('|');
      const found = names.find((name) => typeof exports[name] === 'function');
      if (!found) return { ...answer, missing: `${names[0]} in ${entry}` };
      functions[names[0]] = exports[found];
    }
    answer.parameters = Object.values(functions).map((f) => f.length);
    const returned = runInContext(`(${source})`, context)(functions, { text });
    answer.async = typeof returned?.then === 'function';
    const value = await returned;
    await new Promise((done) => setTimeout(done, 5)); // I/O the code did not wait for
    if (limit) return { ...answer, unsupported: limit };
    return { ...answer, value: value === undefined ? null : JSON.parse(JSON.stringify(value)), io };
  } catch (e) {
    const name = /^(\w+) is not defined$/.exec(e?.message ?? '')?.[1];
    if (limit || (name && name in globalThis)) return { ...answer, unsupported: limit ?? name };
    return { ...answer, threw: String(e), io };
  }
}

const answers = [];
for (const probe of probes) answers.push(await runProbe(probe));
process.stdout.write(JSON.stringify(answers), () => process.exit(0));
