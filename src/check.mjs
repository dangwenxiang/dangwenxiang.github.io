import { access, readFile, readdir } from 'node:fs/promises';
import { extname, join } from 'node:path';

const publicDir = new URL('../public/', import.meta.url).pathname;

async function walk(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await walk(path));
    else files.push(path);
  }
  return files;
}

const files = await walk(publicDir);
const htmlFiles = files.filter((file) => extname(file) === '.html');
const failures = [];
let linkCount = 0;

for (const file of htmlFiles) {
  const html = await readFile(file, 'utf8');
  if (!html.includes('<meta name="viewport"')) failures.push(`${file}: missing viewport meta`);
  if (!html.includes('<main id="main">')) failures.push(`${file}: missing main landmark`);

  const links = [...html.matchAll(/(?:href|src)="([^"]+)"/g)].map((match) => match[1]);
  for (const link of links) {
    if (!link.startsWith('/') || link.startsWith('//')) continue;
    linkCount += 1;
    const pathname = decodeURIComponent(link.split(/[?#]/)[0]);
    if (!pathname) continue;
    let target = join(publicDir, pathname);
    if (!extname(pathname)) target = join(target, 'index.html');
    try {
      await access(target);
    } catch {
      failures.push(`${file}: broken internal link ${link}`);
    }
  }
}

const index = JSON.parse(await readFile(join(publicDir, 'search-index.json'), 'utf8'));
if (index.length < 1) failures.push('search-index.json: no posts');

if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}

console.log(`Checked ${htmlFiles.length} HTML pages, ${linkCount} internal references and ${index.length} search records.`);
