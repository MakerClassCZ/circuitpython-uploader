const esbuild = require('esbuild');

esbuild
  .build({
    entryPoints: ['src/extension.js'],
    outfile: 'dist/extension.js',
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    external: ['vscode', 'serialport', '@serialport/stream', '@serialport/bindings-cpp'],
    sourcemap: false,
  })
  .catch(() => process.exit(1));
