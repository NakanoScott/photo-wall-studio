import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const outDir = path.join(rootDir, 'web-dist');

const filesToCopy = [
  'index.html',
  'styles/lightroom.css',
  'src/layoutEngine.js',
  'src/exportManager.js',
  'src/exportWorker.js',
  'src/sampleGenerator.js',
  'src/app.js',
];

await fs.rm(outDir, { recursive: true, force: true });
for (const rel of filesToCopy) {
  const src = path.join(rootDir, rel);
  const dst = path.join(outDir, rel);
  await fs.mkdir(path.dirname(dst), { recursive: true });
  await fs.copyFile(src, dst);
}

console.log(`Prepared clean web-dist/ (${filesToCopy.length} files).`);
