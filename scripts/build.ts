// Build the package: compile the CLI with tsc and bundle the dashboard with esbuild.
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { build } from 'esbuild';

rmSync('dist', { recursive: true, force: true });
execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.build.json'], { stdio: 'inherit' });

mkdirSync('dist/site', { recursive: true });
await build({
  entryPoints: ['src/site/main.ts'],
  outfile: 'dist/site/app.js',
  bundle: true,
  format: 'esm',
  target: ['es2022'],
  minify: true,
  sourcemap: false,
  legalComments: 'none',
});
copyFileSync('src/site/index.html', 'dist/site/index.html');
copyFileSync('src/site/styles.css', 'dist/site/styles.css');
chmodSync('dist/cli.js', 0o755);
console.log('Built dist/');
