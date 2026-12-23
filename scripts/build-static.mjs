// Býr til src/static-files.ts úr public/ svo fastar skrár (CSS, JS, merki) séu hluti af Worker-kóðanum.
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, extname, relative, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { buildSync } from 'esbuild';

const TYPES = { '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon' };
const out = {};
function addAsset(path, type, buf) {
  out[path] = { type, b64: buf.toString('base64'), v: createHash('sha1').update(buf).digest('hex').slice(0, 10) };
}
function walk(dir) {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) { if (f !== 'vendor') walk(p); continue; }
    const type = TYPES[extname(f)];
    if (!type) continue;
    const buf = readFileSync(p);
    const assetPath = '/' + relative('public', p).split(sep).join('/');
    addAsset(assetPath, type, buf);
  }
}
walk('public');
const [grantAwardsClient] = buildSync({ entryPoints: ['src/grant-awards-client.mjs'], format: 'esm', platform: 'browser', bundle: true, write: false, minify: true, target: 'es2022' }).outputFiles;
addAsset('/js/grant-awards.js', TYPES['.js'], Buffer.from(grantAwardsClient.contents));
const [skipulagClient] = buildSync({ entryPoints: ['src/skipulag-client.ts'], format: 'esm', platform: 'browser', bundle: true, write: false, minify: true, target: 'es2022' }).outputFiles;
addAsset('/js/skipulag.js', TYPES['.js'], Buffer.from(skipulagClient.contents));
const [emailBuilderClient] = buildSync({ entryPoints: ['src/email-builder-client.ts'], format: 'esm', platform: 'browser', bundle: true, write: false, minify: true, target: 'es2022' }).outputFiles;
addAsset('/js/email-builder.js', TYPES['.js'], Buffer.from(emailBuilderClient.contents));
writeFileSync('src/static-files.ts',
  '// Sjálfvirkt búið til af scripts/build-static.mjs. Ekki breyta handvirkt.\n' +
  `export const FILES: Record<string, { type: string; b64: string; v: string }> = ${JSON.stringify(out)};\n`);
console.log(`${Object.keys(out).length} fastar skrár settar í src/static-files.ts`);
