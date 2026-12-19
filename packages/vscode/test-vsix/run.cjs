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
  await vscode.commands.executeCommand('plumbline.showMatrix');
};
