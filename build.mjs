import * as esbuild from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

export const OUT_HTML = 'dist/sky-ace.html';

export const buildOptions = {
  entryPoints: ['src/main.js'],
  bundle: true,
  format: 'iife',
  target: 'es2020',
  outfile: 'dist/bundle.js',
  minify: true,
  legalComments: 'eof',
  logLevel: 'info',
};

// index.html の <!--BUNDLE--> をバンドル済みJSで置き換え、単一HTMLを作る
export function inline() {
  const html = readFileSync('index.html', 'utf8');
  const js = readFileSync('dist/bundle.js', 'utf8').replace(/<\/script/gi, '<\\/script');
  const out = html.replace(/<!--BUNDLE-->[\s\S]*?<\/script>/, () => `<script>\n${js}\n</script>`);
  writeFileSync(OUT_HTML, out);
  console.log(OUT_HTML, (out.length / 1024 / 1024).toFixed(2) + ' MB');
}

if (process.argv[1] && process.argv[1].endsWith('build.mjs')) {
  mkdirSync('dist', { recursive: true });
  await esbuild.build(buildOptions);
  inline();
}
