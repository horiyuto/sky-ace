// 開発用: ソース変更を監視して再ビルドし、LAN 内のスマホからも開けるように配信する
import * as esbuild from 'esbuild';
import { createServer } from 'node:http';
import { readFileSync, mkdirSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { buildOptions, inline, OUT_HTML } from './build.mjs';

const PORT = Number(process.env.PORT) || 8080;

mkdirSync('dist', { recursive: true });
const ctx = await esbuild.context({
  ...buildOptions,
  minify: false,
  sourcemap: 'inline',
  plugins: [{ name: 'inline', setup(b) { b.onEnd((r) => { if (!r.errors.length) inline(); }); } }],
});
await ctx.watch();

createServer((req, res) => {
  if (req.url === '/' || req.url.startsWith('/?') || req.url.startsWith('/index.html')) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(readFileSync(OUT_HTML));
    return;
  }
  res.writeHead(404);
  res.end('not found');
}).listen(PORT, '0.0.0.0', () => {
  console.log(`\nSky Ace dev server: http://localhost:${PORT}/`);
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) console.log(`  LAN: http://${a.address}:${PORT}/`);
  }
});
