import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { spawn } from 'node:child_process';

const root = new URL('../public/', import.meta.url).pathname;
const port = Number(process.env.PORT || 4173);
const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json'
};

const build = spawn(process.execPath, [new URL('./build.mjs', import.meta.url).pathname], {
  stdio: 'inherit'
});

build.on('exit', (code) => {
  if (code !== 0) process.exit(code ?? 1);

  createServer(async (request, response) => {
    try {
      const url = new URL(request.url || '/', `http://${request.headers.host}`);
      let pathname = decodeURIComponent(url.pathname);
      let filePath = normalize(join(root, pathname));
      if (!filePath.startsWith(normalize(root))) throw new Error('Invalid path');

      let info;
      try {
        info = await stat(filePath);
      } catch {
        filePath = join(filePath, 'index.html');
        info = await stat(filePath);
      }
      if (info.isDirectory()) filePath = join(filePath, 'index.html');

      const body = await readFile(filePath);
      response.writeHead(200, {
        'Content-Type': types[extname(filePath)] || 'application/octet-stream',
        'Cache-Control': 'no-cache'
      });
      response.end(body);
    } catch {
      response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end('404 · Page not found');
    }
  }).listen(port, '127.0.0.1', () => {
    console.log(`Preview: http://127.0.0.1:${port}`);
  });
});
