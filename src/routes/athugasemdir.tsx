// Athugasemdir: deildir og þjálfarar sem prófa vefinn skrá villur og ábendingar, með skjáskotum.
// Allir innskráðir geta skráð og séð athugasemdir; starfsmenn merkja þær lagaðar og svara.
// Skjáskot eru geymd undir private/ í R2 og aðeins birt innskráðum (ekki á /media/).
import { type Context, type Hono } from 'hono';
import type { Child } from 'hono/jsx';
import { raw } from 'hono/html';
import { type AppEnv, type User, all, one, run, dateLong } from '../lib';

type PageFn = (c: Context<AppEnv>, title: string, active: string, body: Child, opts?: { error?: string; status?: number }) => Promise<Response>;
type Img = { key: string; name: string; type: string };
type Ath = { id: number; user_id: number | null; author: string; club_id: number | null; club: string | null; page: string; body: string; images: string; status: string; reply: string; replied_by: string; created_at: string; updated_at: string };

export const ATH_STATUS: Record<string, string> = { opin: 'Opin', vinnslu: 'Í vinnslu', lagad: 'Lagað', ekki: 'Á ekki við' };
const PILL: Record<string, string> = { opin: 'pending', vinnslu: 'draft', lagad: 'published', ekki: '' };
export const ATH_OPEN = "status IN ('opin', 'vinnslu')";
const FILTERS: [string, string, string][] = [['', 'Óafgreiddar', ATH_OPEN], ['lagad', 'Lagaðar', "status IN ('lagad', 'ekki')"], ['allar', 'Allar', '1']];
const MAX_IMAGES = 6;
const MAX_MB = 10;
const IMG_TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };
const isStaff = (u: User) => (u.role === 'admin' || u.role === 'editor') && !u.areas;
const when = (s: string) => `${dateLong(s.slice(0, 10))} kl. ${s.slice(11, 16)}`;
const parseImgs = (s: string): Img[] => { try { const a = JSON.parse(s || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } };

export async function openAthugasemdir(db: D1Database): Promise<number> {
  try { return (await one<{ n: number }>(db, `SELECT count(*) AS n FROM athugasemdir WHERE ${ATH_OPEN}`))?.n ?? 0; } catch { return 0; }
}

// Líma skjáskot (Ctrl+V / Cmd+V) beint inn í formið, og forskoðun valinna mynda
const PASTE_JS = `(function(){var f=document.querySelector('form[data-ath]');if(!f)return;var inp=f.querySelector('input[type=file]'),list=f.querySelector('[data-ath-files]'),max=${MAX_IMAGES};
function show(){list.innerHTML='';Array.prototype.forEach.call(inp.files,function(file,i){var li=document.createElement('li');var img=document.createElement('img');img.alt='';img.src=URL.createObjectURL(file);li.appendChild(img);
var b=document.createElement('button');b.type='button';b.className='btn small ghost';b.textContent='Fjarlægja';b.onclick=function(){var dt=new DataTransfer();Array.prototype.forEach.call(inp.files,function(x,j){if(j!==i)dt.items.add(x)});inp.files=dt.files;show()};li.appendChild(b);list.appendChild(li)})}
function add(files){var dt=new DataTransfer();Array.prototype.forEach.call(inp.files,function(x){dt.items.add(x)});files.forEach(function(x){if(dt.files.length<max)dt.items.add(x)});inp.files=dt.files;show()}
inp.addEventListener('change',show);
f.addEventListener('paste',function(e){var items=(e.clipboardData||{}).items||[];var got=[];Array.prototype.forEach.call(items,function(it){if(it.kind==='file'&&/^image\\//.test(it.type)){var x=it.getAsFile();if(x)got.push(new File([x],'skjaskot-'+Date.now()+'-'+got.length+'.'+(x.type.split('/')[1]||'png'),{type:x.type}))}});if(got.length){e.preventDefault();add(got)}});
var drop=f.querySelector('[data-ath-drop]');if(drop){['dragover','dragenter'].forEach(function(t){drop.addEventListener(t,function(e){e.preventDefault();drop.classList.add('on')})});['dragleave','drop'].forEach(function(t){drop.addEventListener(t,function(){drop.classList.remove('on')})});
drop.addEventListener('drop',function(e){e.preventDefault();add(Array.prototype.filter.call(e.dataTransfer.files,function(x){return /^image\\//.test(x.type)}))})}})();`;

export function registerAthugasemdir(app: Hono<AppEnv>, page: PageFn, head: (c: Context<AppEnv>) => Promise<Child>) {
  app.get('/athugasemdir', async (c) => {
    const db = c.env.DB;
    const u = c.get('user')!;
    const staff = isStaff(u);
    const stada = c.req.query('stada') ?? '';
    const filter = FILTERS.find(([k]) => k === stada) ?? FILTERS[0];
    const rows = await all<Ath>(db, `SELECT a.*, cl.name AS club FROM athugasemdir a LEFT JOIN clubs cl ON cl.id = a.club_id WHERE ${filter[2].replace(/status/g, 'a.status')} ORDER BY a.created_at DESC, a.id DESC LIMIT 300`);
    const counts = Object.fromEntries(await Promise.all(FILTERS.map(async ([k, , w]) => [k, (await one<{ n: number }>(db, `SELECT count(*) AS n FROM athugasemdir WHERE ${w}`))?.n ?? 0])));
    const msg = { skrad: 'Takk! Athugasemdin var skráð.', vistad: 'Vistað.', eytt: 'Athugasemdinni var eytt.' }[c.req.query('m') ?? ''];
    const err = c.req.query('villa');
    const body = (
      <>
        {staff ? await head(c) : <h1>Athugasemdir</h1>}
        <p class="lead">Hér eru skráðar villur og ábendingar um vefinn og vefumsjónina. Lýstu hvað er að og hvar, og bættu við skjáskoti ef það hjálpar. Allir sem hafa aðgang að vefumsjón sjá athugasemdirnar, svo skoðaðu listann fyrst ef þú heldur að einhver hafi þegar nefnt það sama.</p>
        {msg && <div class="flash ok" role="status">{msg}</div>}
        {err && <div class="flash err" role="alert">{err}</div>}
        <section class="panel">
          <h2>Ný athugasemd</h2>
          <form method="post" action="/stjorn/athugasemdir" enctype="multipart/form-data" data-ath class="ath-form">
            <div class="field"><label for="ath-body">Athugasemd</label>
              <textarea id="ath-body" name="body" rows={5} required maxlength={5000} placeholder="Hvað er að, eða hvað mætti betur fara?"></textarea></div>
            <div class="field"><label for="ath-page">Hvar á vefnum? (valfrjálst)</label>
              <input id="ath-page" name="page" maxlength={500} value={c.req.query('slod') ?? ''} placeholder="T.d. slóð síðunnar eða Mín deild › Hópar á vefnum" /></div>
            <div class="field ath-drop" data-ath-drop>
              <label for="ath-img">Skjáskot (valfrjálst, mest {MAX_IMAGES})</label>
              <input id="ath-img" name="images" type="file" accept="image/png,image/jpeg,image/gif,image/webp" multiple />
              <p class="muted small">Þú getur líka límt skjáskot beint inn (Ctrl+V eða ⌘+V) eða dregið myndir hingað. Hver mynd má vera allt að {MAX_MB} MB.</p>
              <ul class="ath-files" data-ath-files></ul>
            </div>
            <div class="form-actions"><button class="btn">Senda athugasemd</button></div>
          </form>
        </section>
        <nav class="chips">{FILTERS.map(([k, label]) => <a href={`/stjorn/athugasemdir${k ? '?stada=' + k : ''}`} class={filter[0] === k ? 'on' : ''}>{label} ({counts[k]})</a>)}</nav>
        {rows.length === 0 && <p class="muted">{filter[0] === '' ? 'Engar óafgreiddar athugasemdir.' : 'Engar athugasemdir í þessum flokki.'}</p>}
        {rows.map((a) => {
          const imgs = parseImgs(a.images);
          const mine = a.user_id === u.id;
          return (
            <article class={`panel ath-item ath-${a.status}`} id={`a${a.id}`}>
              <div class="mis-head">
                <p class="ath-meta"><strong>{a.author || 'Óþekktur'}</strong>{a.club && <> · {a.club}</>} · <time datetime={a.created_at.replace(' ', 'T')}>{when(a.created_at)}</time></p>
                <span class={`pill ${PILL[a.status] ?? ''}`}>{ATH_STATUS[a.status] ?? a.status}</span>
              </div>
              {a.page && <p class="muted small">Hvar: {/^\/|^https?:\/\//.test(a.page) ? <a href={a.page} target="_blank" rel="noopener">{a.page}</a> : a.page}</p>}
              <p class="mis-body">{a.body}</p>
              {imgs.length > 0 && <ul class="ath-imgs">{imgs.map((im, n) => (
                <li><a href={`/stjorn/athugasemdir/${a.id}/mynd/${n}`} target="_blank" rel="noopener"><img src={`/stjorn/athugasemdir/${a.id}/mynd/${n}`} alt={`Skjáskot ${n + 1}: ${im.name}`} loading="lazy" /></a></li>
              ))}</ul>}
              {a.reply && <p class="mis-note"><strong>Svar{a.replied_by ? ` frá ${a.replied_by}` : ''}:</strong> {a.reply}</p>}
              {staff ? (
                <details class="mis-edit">
                  <summary>Afgreiða eða svara</summary>
                  <form method="post" action={`/stjorn/athugasemdir/${a.id}`}>
                    <input type="hidden" name="back" value={filter[0]} />
                    <fieldset class="mis-status"><legend>Staða</legend>
                      {Object.entries(ATH_STATUS).map(([k, label]) => <label class="check"><input type="radio" name="status" value={k} checked={a.status === k} /> {label}</label>)}
                    </fieldset>
                    <div class="field"><label for={`r${a.id}`}>Svar til þess sem skráði (valfrjálst)</label><textarea id={`r${a.id}`} name="reply" rows={2}>{a.reply}</textarea></div>
                    <div class="form-actions"><button class="btn small" name="action" value="save">Vista</button>
                      {u.role === 'admin' && <button class="btn small ghost danger" name="action" value="delete" data-confirm-btn="Eyða þessari athugasemd og skjáskotum hennar?">Eyða</button>}</div>
                  </form>
                </details>
              ) : mine && a.status === 'opin' && (
                <form method="post" action={`/stjorn/athugasemdir/${a.id}`} class="ath-own">
                  <input type="hidden" name="back" value={filter[0]} />
                  <button class="btn small ghost danger" name="action" value="delete" data-confirm-btn="Eyða athugasemdinni þinni?">Eyða athugasemd</button>
                </form>
              )}
            </article>
          );
        })}
        <script>{raw(PASTE_JS)}</script>
      </>
    );
    return page(c, 'Athugasemdir', staff ? 'yfirferd' : 'athugasemdir', body);
  });

  app.post('/athugasemdir', async (c) => {
    const u = c.get('user')!;
    const f = await c.req.formData();
    const body = String(f.get('body') ?? '').trim().slice(0, 5000);
    const pageRef = String(f.get('page') ?? '').trim().slice(0, 500);
    const files = f.getAll('images').filter((x): x is File => x instanceof File && x.size > 0);
    const fail = (v: string) => c.redirect('/stjorn/athugasemdir?' + new URLSearchParams({ villa: v }));
    if (!body && !files.length) return fail('Skrifaðu athugasemd eða bættu við skjáskoti.');
    if (files.length > MAX_IMAGES) return fail(`Mest ${MAX_IMAGES} skjáskot í hverri athugasemd. Engu var bætt við.`);
    for (const file of files) {
      if (!IMG_TYPES[file.type]) return fail(`„${file.name}“ er ekki mynd (PNG, JPG, GIF eða WebP). Engu var bætt við.`);
      if (file.size > MAX_MB * 1024 * 1024) return fail(`„${file.name}“ er stærri en ${MAX_MB} MB. Engu var bætt við.`);
    }
    const d = new Date();
    const imgs: Img[] = [];
    for (const file of files) {
      const key = `private/athugasemdir/${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${crypto.randomUUID()}.${IMG_TYPES[file.type]}`;
      await c.env.MEDIA.put(key, file.stream(), { httpMetadata: { contentType: file.type } });
      imgs.push({ key, name: file.name.slice(0, 120), type: file.type });
    }
    await run(c.env.DB, 'INSERT INTO athugasemdir (user_id, author, club_id, page, body, images) VALUES (?, ?, ?, ?, ?, ?)',
      u.id, u.name || u.email, u.club_id ?? null, pageRef, body, JSON.stringify(imgs));
    return c.redirect('/stjorn/athugasemdir?m=skrad');
  });

  app.post('/athugasemdir/:id{[0-9]+}', async (c) => {
    const u = c.get('user')!;
    const db = c.env.DB;
    const a = await one<Ath>(db, 'SELECT * FROM athugasemdir WHERE id = ?', c.req.param('id'));
    if (!a) return c.text('Athugasemd fannst ekki', 404);
    const f = await c.req.formData();
    const back = String(f.get('back') ?? '');
    const to = (m: string) => c.redirect(`/stjorn/athugasemdir?${FILTERS.some(([k]) => k && k === back) ? 'stada=' + back + '&' : ''}m=${m}`);
    if (f.get('action') === 'delete') {
      const own = a.user_id === u.id && a.status === 'opin';
      if (!(u.role === 'admin' || own)) return c.text('Þú hefur ekki aðgang að þessu.', 403);
      for (const im of parseImgs(a.images)) if (im.key?.startsWith('private/athugasemdir/')) await c.env.MEDIA.delete(im.key);
      await run(db, 'DELETE FROM athugasemdir WHERE id = ?', a.id);
      return to('eytt');
    }
    if (!isStaff(u)) return c.text('Þú hefur ekki aðgang að þessu.', 403);
    const status = String(f.get('status') ?? a.status);
    const reply = String(f.get('reply') ?? '').trim().slice(0, 5000);
    await run(db, "UPDATE athugasemdir SET status = ?, reply = ?, replied_by = ?, updated_at = datetime('now') WHERE id = ?",
      ATH_STATUS[status] ? status : a.status, reply, reply ? (reply === a.reply ? a.replied_by : (u.name || u.email)) : '', a.id);
    return to('vistad');
  });

  // Skjáskot: aðeins fyrir innskráða (allar slóðir undir /stjorn krefjast innskráningar)
  app.get('/athugasemdir/:id{[0-9]+}/mynd/:n{[0-9]+}', async (c) => {
    const a = await one<{ images: string }>(c.env.DB, 'SELECT images FROM athugasemdir WHERE id = ?', c.req.param('id'));
    const im = a ? parseImgs(a.images)[Number(c.req.param('n'))] : undefined;
    const obj = im?.key ? await c.env.MEDIA.get(im.key) : null;
    if (!obj) return c.text('Mynd fannst ekki', 404);
    return new Response(obj.body, { headers: { 'content-type': im!.type || 'image/png', 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff' } });
  });
}
