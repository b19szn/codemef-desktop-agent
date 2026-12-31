// Compiles native/helper.cs with the C# compiler that ships with Windows.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const fw = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319');
const wpf = path.join(fw, 'WPF');
const out = path.join(root, 'build', 'codemef-helper.exe');
fs.mkdirSync(path.dirname(out), { recursive: true });

execFileSync(path.join(fw, 'csc.exe'), [
  '/nologo', '/target:exe', '/optimize+', '/platform:x64', `/out:${out}`,
  `/win32manifest:${path.join(root, 'native', 'helper.manifest')}`,
  '/r:System.dll', '/r:System.Core.dll', '/r:Microsoft.CSharp.dll', '/r:System.Drawing.dll',
  '/r:System.Windows.Forms.dll', '/r:System.Web.Extensions.dll',
  ...['WindowsBase', 'UIAutomationClient', 'UIAutomationTypes'].map((n) => `/r:${path.join(wpf, n + '.dll')}`),
  path.join(root, 'native', 'helper.cs'),
], { stdio: 'inherit' });
console.log('Built', path.relative(root, out));
