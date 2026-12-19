import * as esbuild from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync, cpSync, existsSync } from 'node:fs';

export const OUT_HTML = 'dist/sky-ace.html';
export const BGM_DIR = 'bgm';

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

// 収録BGM（mp3）は HTML に入れず、dist/bgm に並べて面ごとに読み込む
export function copyBgm() {
  if (!existsSync(BGM_DIR)) return;
  cpSync(BGM_DIR, `dist/${BGM_DIR}`, { recursive: true, filter: (src) => !src.endsWith('manifest.json') });
}

if (process.argv[1] && process.argv[1].endsWith('build.mjs')) {
  mkdirSync('dist', { recursive: true });
  await esbuild.build(buildOptions);
  inline();
  copyBgm();
}
