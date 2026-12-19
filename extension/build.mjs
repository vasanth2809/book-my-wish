import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const esbuild = require(path.resolve(__dirname, '../frontend/node_modules/esbuild'));

const distDir = path.join(__dirname, 'dist');
const distTestsDir = path.join(__dirname, 'dist-tests');
const buildTests = process.argv.includes('--tests');

function copyFile(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

function copyDir(srcDir, destDir) {
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const src = path.join(srcDir, entry.name);
    const dest = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDir(src, dest);
    } else {
      fs.copyFileSync(src, dest);
    }
  }
}

async function buildExtension() {
  fs.rmSync(distDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(distDir, 'sidepanel'), { recursive: true });

  await Promise.all([
    esbuild.build({
      entryPoints: [path.join(__dirname, 'src/background/index.ts')],
      bundle: true,
      format: 'esm',
      target: 'es2022',
      platform: 'browser',
      outfile: path.join(distDir, 'background.js'),
      sourcemap: true,
      minify: false,
    }),
    esbuild.build({
      entryPoints: [path.join(__dirname, 'src/content/index.ts')],
      bundle: true,
      format: 'iife',
      target: 'es2022',
      platform: 'browser',
      outfile: path.join(distDir, 'content.js'),
      sourcemap: true,
      minify: false,
    }),
    esbuild.build({
      entryPoints: [path.join(__dirname, 'src/sidepanel/main.ts')],
      bundle: true,
      format: 'esm',
      target: 'es2022',
      platform: 'browser',
      outfile: path.join(distDir, 'sidepanel/main.js'),
      sourcemap: true,
      minify: false,
    }),
  ]);

  copyFile(path.join(__dirname, 'manifest.json'), path.join(distDir, 'manifest.json'));
  copyFile(path.join(__dirname, 'src/content/content.css'), path.join(distDir, 'content.css'));
  copyFile(
    path.join(__dirname, 'src/sidepanel/index.html'),
    path.join(distDir, 'sidepanel/index.html'),
  );
  copyFile(
    path.join(__dirname, 'src/sidepanel/sidepanel.css'),
    path.join(distDir, 'sidepanel/sidepanel.css'),
  );
  copyDir(path.join(__dirname, 'icons'), path.join(distDir, 'icons'));

  console.log('Built unpacked extension -> extension/dist/');
}

async function buildUnitTests() {
  fs.rmSync(distTestsDir, { recursive: true, force: true });
  fs.mkdirSync(distTestsDir, { recursive: true });
  await esbuild.build({
    entryPoints: [path.join(__dirname, 'tests/unit.test.ts')],
    bundle: true,
    format: 'esm',
    target: 'es2022',
    platform: 'node',
    outfile: path.join(distTestsDir, 'unit.test.mjs'),
    sourcemap: true,
  });
  console.log('Built unit tests -> extension/dist-tests/unit.test.mjs');
}

await buildExtension();
if (buildTests) {
  await buildUnitTests();
}
