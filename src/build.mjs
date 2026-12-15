import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

const template = fs.readFileSync(path.join(__dirname, 'index.template.html'), 'utf8');
const three = fs.readFileSync(path.join(root, 'vendor', 'three.min.js'), 'utf8');
const scene = fs.readFileSync(path.join(__dirname, 'scene.js'), 'utf8');

if (!template.includes('/*__THREE__*/')) throw new Error('Three placeholder missing');
if (!template.includes('/*__SCENE__*/')) throw new Error('Scene placeholder missing');

const output = template
  .replace('/*__THREE__*/', () => three)
  .replace('/*__SCENE__*/', () => scene);

const outPath = path.join(root, 'ocean-terminus.html');
fs.writeFileSync(outPath, output, 'utf8');
console.log(`Built ${outPath} (${(Buffer.byteLength(output) / 1024 / 1024).toFixed(2)} MB)`);
// index.html 让 GitHub Pages 根目录直接可访问
const indexPath = path.join(root, 'index.html');
fs.writeFileSync(indexPath, output, 'utf8');
console.log(`Built ${indexPath}`);
