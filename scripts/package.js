'use strict';
// Builds the universal VSIX plus one VSIX per platform target, each carrying only its serialport prebuild.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const TARGETS = ['win32-x64', 'win32-arm64', 'darwin-x64', 'darwin-arm64', 'linux-x64', 'linux-arm64', 'linux-armhf'];
const PREBUILDS_REL = path.join('node_modules', '@serialport', 'bindings-cpp', 'prebuilds');

function prebuildFor(target) {
  if (target.startsWith('darwin-')) return 'darwin-x64+arm64';
  if (target === 'linux-armhf') return 'linux-arm';
  return target;
}

function run(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed (${r.status ?? r.error})`);
}

function packageAll(root) {
  const version = require(path.join(root, 'package.json')).version;
  const vsce = ['--yes', '@vscode/vsce@4.1.1', 'package'];
  const skip = new Set(['.git', '.superpowers']);

  run('npx', [...vsce, '--no-update-package-json', '-o', path.join(root, `circuitpython-uploader-${version}.vsix`)], root);

  for (const target of TARGETS) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `cpu-${target}-`));
    try {
      fs.cpSync(root, tmp, {
        recursive: true,
        filter: (src) => !skip.has(path.basename(src)) && !src.endsWith('.vsix'),
      });
      const dir = path.join(tmp, PREBUILDS_REL);
      for (const name of fs.readdirSync(dir)) {
        if (name !== prebuildFor(target)) fs.rmSync(path.join(dir, name), { recursive: true, force: true });
      }
      run('npx', [...vsce, '--target', target, '--no-update-package-json',
        '-o', path.join(root, `circuitpython-uploader-${target}-${version}.vsix`)], tmp);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }
}

module.exports = { prebuildFor, TARGETS };

if (require.main === module) packageAll(path.resolve(__dirname, '..'));
