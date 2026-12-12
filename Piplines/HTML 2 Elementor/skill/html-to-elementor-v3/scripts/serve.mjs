import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
const root = resolve(process.argv[2]);
const port = Number(process.argv[3] || 8791);
createServer((req, rsp) => {
  const urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const file = join(root, urlPath.replace(/^\/+/, ''));
  if (!existsSync(file) || !statSync(file).isFile()) { rsp.writeHead(404); rsp.end('nf'); return; }
  rsp.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
  rsp.end(readFileSync(file));
}).listen(port, '127.0.0.1', () => console.log('serving', root, 'on', port));
