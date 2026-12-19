// Runs inside VS Code (scripts/test-vsix.mjs): activates the installed Plumbline VSIX on the opened example and checks
// that it scanned it. A thrown error fails the run.
const assert = require('node:assert/strict');
const vscode = require('vscode');

exports.run = async function run() {
  const extension = vscode.extensions.getExtension('plumbline.plumbline-vscode');
  assert.ok(extension, 'the Plumbline extension is installed');
  const api = await extension.activate();
  const roots = await api.roots();
  const expected = JSON.parse(process.env.PLUMBLINE_EXPECT);
  console.log('Plumbline roots:', JSON.stringify(roots));
  assert.deepEqual(roots, expected);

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
