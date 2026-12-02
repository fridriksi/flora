// Hleður myndum úr möppu í R2-geymsluna flora-media (lykill = slóð innan möppunnar, t.d. wix/e54f51_….jpg).
// Notkun: node scripts/upload-media.mjs <mappa> [--remote]   (án --remote fer allt í staðbundna þróunargeymslu)
import { execFile } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const dir = process.argv[2];
const remote = process.argv.includes('--remote');
if (!dir) { console.error('Notkun: node scripts/upload-media.mjs <mappa> [--remote]'); process.exit(1); }
const files = [];
const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); statSync(p).isDirectory() ? walk(p) : files.push(p); } };
walk(dir);
const type = (f) => f.endsWith('.png') ? 'image/png' : f.endsWith('.mp4') ? 'video/mp4' : 'image/jpeg';
let done = 0;
const queue = [...files];
async function worker() {
  while (queue.length) {
    const f = queue.shift();
    const key = relative(dir, f).split('\\').join('/');
    await run('npx', ['wrangler', 'r2', 'object', 'put', `flora-media/${key}`, '--file', f, '--content-type', type(f), remote ? '--remote' : '--local'], { maxBuffer: 1 << 24 });
    done++;
    if (done % 25 === 0 || done === files.length) console.log(`${done}/${files.length}`);
  }
}
await Promise.all(Array.from({ length: remote ? 6 : 4 }, worker));
