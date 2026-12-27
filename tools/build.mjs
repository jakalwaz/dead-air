import { build } from 'esbuild';
import { copyFileSync, mkdirSync } from 'node:fs';
const at = (p) => new URL(`../${p}`, import.meta.url);
await build({ entryPoints: { app: 'src/main.js' }, outdir: 'site', bundle: true, minify: true, format: 'iife', target: 'es2023', legalComments: 'none', banner: { js: '/* Includes Mediabunny, MPL-2.0, https://github.com/Vanilagy/mediabunny */' } });
mkdirSync(at('site/fonts'), { recursive: true });
copyFileSync(at('node_modules/@fontsource-variable/archivo/files/archivo-latin-wdth-normal.woff2'), at('site/fonts/archivo.woff2'));
