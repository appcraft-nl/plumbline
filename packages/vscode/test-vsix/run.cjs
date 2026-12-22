// Runs inside VS Code (scripts/test-vsix.mjs): activates the installed Plumbline VSIX on the opened example and checks
// that it scanned it. A thrown error fails the run.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const vscode = require('vscode');

/** Starts an MCP stdio server, initializes it and returns the names of its tools. */
function listTools({ command, args, env }) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'inherit'] });
    const timer = setTimeout(() => { child.kill(); reject(new Error('the MCP server did not answer')); }, 20000);
    let buffer = '';
    const send = (message) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
    child.on('error', reject);
    child.stdout.on('data', (chunk) => {
      buffer += chunk;
      for (let i; (i = buffer.indexOf('\n')) !== -1; buffer = buffer.slice(i + 1)) {
        const message = JSON.parse(buffer.slice(0, i));
        if (message.id === 1) {
          send({ method: 'notifications/initialized' });
          send({ id: 2, method: 'tools/list' });
        } else if (message.id === 2) {
          clearTimeout(timer);
          child.kill();
          resolve(message.result.tools.map((t) => t.name));
        }
      }
    });
    send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test-vsix', version: '0' } } });
  });
}

const sortBy = (list) => [...list].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

exports.run = async function run() {
  const extension = vscode.extensions.getExtension('appcraft-nl.plumbline-vscode');
  assert.ok(extension, 'the Plumbline extension is installed');
  const api = await extension.activate();
  const roots = await api.roots();
  const expected = JSON.parse(process.env.PLUMBLINE_EXPECT);
  console.log('Plumbline roots:', JSON.stringify(roots));
  assert.deepEqual(roots, expected);

  // Problems: one diagnostic per import behind each violation.
  const problems = JSON.parse(process.env.PLUMBLINE_PROBLEMS);
  const reported = vscode.languages.getDiagnostics()
    .flatMap(([uri, list]) => list.filter((d) => d.source === 'Plumbline').map((d) => ({
      file: uri.fsPath, line: d.range.start.line + 1, severity: d.severity === vscode.DiagnosticSeverity.Error ? 'error' : 'warn',
      message: d.message, related: d.relatedInformation?.map((r) => r.location.uri.fsPath),
    })));
  console.log('Plumbline problems:', reported.length);
  assert.deepEqual(sortBy(reported), sortBy(problems));

  // MCP: the server provided for the root starts as VS Code would start it, and lists Plumbline's tools.
  const servers = await api.mcpServers();
  assert.deepEqual(servers.map((s) => s.label), ['Plumbline: ts-shop']);
  const tools = await listTools(servers[0]);
  console.log('Plumbline MCP tools:', tools.join(', '));
  assert.ok(tools.includes('can_import'), 'the MCP server offers can_import');

  // Uses, from the built-in TypeScript server: references, without the import naming what it imports. order.ts calls
  // price() once; checkout.ts uses Order once (`new Order`). The server answers partially while it loads the project,
  // so count afresh (each api.uses call does) until the answer is complete.
  const cells = [['src/domain/order.ts', 'src/domain/pricing.ts'], ['src/app', 'src/domain']];
  const want = [['src/domain/order.ts', 'src/domain/pricing.ts', 1], ['src/app', 'src/domain', 1]];
  let uses;
  for (const until = Date.now() + 30000; Date.now() < until; await new Promise((r) => setTimeout(r, 500))) {
    uses = await api.uses(expected[0].root, cells);
    if (JSON.stringify(uses) === JSON.stringify(want)) break;
  }
  console.log('Plumbline uses:', JSON.stringify(uses));
  assert.deepEqual(uses, want);

  // The installed VSIX carries the actual browser matcher and its classic script runs without Node imports.
  const matcherAsset = readFileSync(join(extension.extensionPath, 'node_modules', '@plumbline', 'viz', 'dist', 'path-match.iife.js'), 'utf8');
  const browser = { window: {} };
  runInNewContext(matcherAsset, browser);
  assert.equal(browser.window.pathMatch.matchGlob('**/a', 'a'), true);
  assert.equal(browser.window.pathMatch.covers('src/?', 'src/a/file.ts'), true);

  // The matrix panel: its page loads under the webview's Content Security Policy and reports no errors.
  await vscode.commands.executeCommand('plumbline.showMatrix');
  const deadline = Date.now() + 15000;
  while (!api.panels().some((p) => p.ready) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
  await new Promise((r) => setTimeout(r, 500)); // let a late error arrive
  console.log('Plumbline panels:', JSON.stringify(api.panels()));
  assert.deepEqual(api.panels(), [{ root: expected[0].root, ready: true, errors: [] }]);
  const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
  assert.equal(tab?.label, 'Plumbline: ts-shop');
  if (process.env.PLUMBLINE_PAUSE_MS) await new Promise((r) => setTimeout(r, Number(process.env.PLUMBLINE_PAUSE_MS)));
};
