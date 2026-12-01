import { asset } from '../static';
import type { Child, FC } from 'hono/jsx';
import type { User } from '../lib';
import type { Field } from '../content-types';
import { contentTypes } from '../content-types';

const ROLE_LABEL: Record<string, string> = { admin: 'Stjórnandi', editor: 'Ritstjóri', club: 'Deildaraðgangur' };

export const AdminLayout: FC<{ title: string; user: User | null; active?: string; flash?: string; error?: string; pending?: number; applications?: number; features?: Record<string, boolean>; master?: boolean; viewAs?: { current: string; label: string; clubs: { id: number; name: string }[] }; children?: Child }> = ({ title, user, active, flash, error, pending, applications, features = {}, master, viewAs, children }) => {
  const staff = user && (user.role === 'admin' || user.role === 'editor');
  const link = (href: string, label: string, key: string | string[], badge?: number) => (
    <li><a href={href} class={([] as string[]).concat(key).includes(active ?? '') ? 'on' : ''}>{label}{badge ? <span class="badge">{badge}</span> : null}</a></li>
  );
  return (
    <html lang="is">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex" />
        <title>{title} – Vefumsjón Flóru</title>
        <link rel="icon" href="/img/favicon.png" type="image/png" />
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@600;700;800&family=Barlow:ital,wght@0,400;0,500;0,600;0,700;1,400&display=swap" />
        <link rel="stylesheet" href={asset('/css/admin.css')} />
      </head>
      <body>
        {user ? (
          <div class="admin">
            <aside class="side">
              <a class="side-brand" href="/stjorn"><img src="/img/flora-takn.png" alt="" width="22" />Vefumsjón Flóru</a>
              <nav>
                {staff ? (
                  // Raðað eftir sömu fjórum hlutum og aðalvalmynd vefsins
                  <>
                    <ul>
                      {link('/stjorn', 'Yfirlit', 'home', user.role === 'admin' ? pending : undefined)}
                    </ul>
                    <h3 class="side-h">Plöntur</h3>
                    <ul>
                      {link('/stjorn/plontur', 'Plöntuskrá', 'plontur')}
                    </ul>
                    <h3 class="side-h">Fréttir og tilboð</h3>
                    <ul>
                      {link('/stjorn/frettir', 'Fréttir og tilboð', 'frettir')}
                      {link('/stjorn/myndasofn', 'Myndasöfn', 'myndasofn')}
                      {link('/stjorn/vidburdir', 'Viðburðir og námskeið', 'vidburdir')}
                      {features.samskipti && link('/stjorn/samskipti', 'Samskipti', 'samskipti')}
                      {features.umsoknir && link('/stjorn/umsoknir', 'Umsóknir', 'umsoknir', applications)}
                    </ul>
                    <h3 class="side-h">Vefurinn</h3>
                    <ul>
                      {link('/stjorn/sidur', 'Síður og valmynd', 'sidur')}
                      {link('/stjorn/stillingar', 'Forsíða og stillingar', 'stillingar')}
                      {link('/stjorn/styrktaradilar', features.auglysingar ? 'Samstarfsaðilar og auglýsingar' : 'Samstarfsaðilar', ['styrktaradilar', 'auglysingar'])}
                      {link('/stjorn/skrar', 'Myndir og skjöl', 'skrar')}
                      {user.role === 'admin' && link('/stjorn/notendur', 'Notendur', 'notendur')}
                      {master && link('/stjorn/master', 'Master', 'master')}
                    </ul>
                  </>
                ) : (
                  <ul>
                    {link('/stjorn', 'Yfirlit', 'home')}
                    {contentTypes.filter((t) => t.clubSubmit || t.clubOwnRecord || t.clubManage).map((t) =>
                      link(t.clubOwnRecord ? `/stjorn/${t.key}/${user.club_id ?? 0}` : `/stjorn/${t.key}`, t.clubOwnRecord ? 'Mín deild' : t.label, t.key))}
                    {features.samskipti && link('/stjorn/samskipti', 'Samskipti', 'samskipti')}
                    {link('/stjorn/skrar', 'Myndir og skjöl', 'skrar')}
                  </ul>
                )}
              </nav>
              <div class="side-user">
                <span>{user.name || user.email}</span>
                <small>{ROLE_LABEL[user.role]}</small>
                {viewAs && (
                  <form method="post" action="/stjorn/syn" class="view-as">
                    <label for="syn">Sýn</label>
                    <select id="syn" name="syn" data-autosubmit>
                      <option value="" selected={!viewAs.current}>Stjórnandi (eigin aðgangur)</option>
                      <option value="editor" selected={viewAs.current === 'editor'}>Ritstjóri</option>
                      <optgroup label="Deildaraðgangur">
                        {viewAs.clubs.map((cl) => <option value={`club:${cl.id}`} selected={viewAs.current === `club:${cl.id}`}>{cl.name}</option>)}
                      </optgroup>
                    </select>
                    <noscript><button class="btn small ghost">Skipta</button></noscript>
                  </form>
                )}
                <div><a href="/stjorn/adgangur">Lykilorð</a> · <a href="/" target="_blank">Skoða vef</a> · <form method="post" action="/stjorn/utskra" class="inline"><button class="linklike">Skrá út</button></form></div>
              </div>
            </aside>
            <main class="main">
              {viewAs?.current && (
                <div class="view-banner" role="status">
                  <span>Þú skoðar vefumsjónina sem <strong>{viewAs.label}</strong>. Réttindi eru takmörkuð og allar aðgerðir eru skráðar á þig.</span>
                  <form method="post" action="/stjorn/syn" class="inline"><input type="hidden" name="syn" value="" /><button class="btn small">Hætta</button></form>
                </div>
              )}
              {flash && <div class="flash ok" role="status">{flash}</div>}
              {error && <div class="flash err" role="alert">{error}</div>}
              {children}
            </main>
          </div>
        ) : (
          <main class="login-main">{children}</main>
        )}
        <script src="https://cdn.jsdelivr.net/npm/tinymce@6.8.5/tinymce.min.js" referrerpolicy="origin"></script>
        <script src={asset('/js/admin.js')} data-tinymce-is={asset('/js/tinymce-is.js')}></script>
      </body>
    </html>
  );
};

function toInput(type: string, v: unknown): string {
  if (v === null || v === undefined) return '';
  const s = String(v);
  if (type === 'datetime') return s.replace(' ', 'T').slice(0, 16);
  if (type === 'date') return s.slice(0, 10);
  return s;
}

type Opt = { id: number; label: string; group?: string; data?: Record<string, string> };
export const FieldInput: FC<{ f: Field; value: unknown; options?: Opt[] }> = ({ f, value, options }) => {
  const id = 'f_' + f.name;
  const v = toInput(f.type, value);
  let input: Child;
  switch (f.type) {
    case 'textarea':
      input = <textarea id={id} name={f.name} rows={3} required={f.required}>{v}</textarea>;
      break;
    case 'richtext':
      input = <textarea id={id} name={f.name} class="rte" rows={14}>{v}</textarea>;
      break;
    case 'time':
      input = <input id={id} name={f.name} type="time" value={v} required={f.required} step={300} />;
      break;
    case 'select':
      input = (
        <select id={id} name={f.name}>
          {Object.entries(f.options ?? {}).map(([k, l]) => <option value={k} selected={k === v}>{l}</option>)}
        </select>
      );
      break;
    case 'multiselect': {
      // Fellilisti með gátreitum: hægt að velja margar greinar (geymt sem „Golf, Sund“)
      const picked = String(value ?? '').split(/\s*,\s*/).filter(Boolean);
      const opts = { ...(f.options ?? {}), ...Object.fromEntries(picked.filter((p) => !(p in (f.options ?? {}))).map((p) => [p, p])) };
      input = (
        <details class="multi" id={id} data-multi>
          <summary><span data-multi-label data-empty="Veldu">{picked.length ? picked.join(', ') : 'Veldu'}</span></summary>
          <div class="multi-opts">
            {Object.entries(opts).map(([k, l]) => <label class="check"><input type="checkbox" name={f.name} value={k} checked={picked.includes(k)} /> {l}</label>)}
          </div>
        </details>
      );
      break;
    }
    case 'club':
    case 'event':
    case 'album':
      input = (
        <select id={id} name={f.name}>
          <option value="">— Ekkert —</option>
          {(() => {
            // Valmöguleikar í flokkum (t.d. liðin mót / fram undan); gögn fylgja svo formið geti fyllt út reiti
            const item = (o: Opt) => <option value={String(o.id)} selected={String(o.id) === v} {...Object.fromEntries(Object.entries(o.data ?? {}).map(([k, d]) => ['data-' + k, d]))}>{o.label}</option>;
            const opts = options ?? [];
            if (!opts.some((o) => o.group)) return opts.map(item);
            const groups = [...new Set(opts.map((o) => o.group ?? ''))];
            return groups.map((g) => <optgroup label={g}>{opts.filter((o) => (o.group ?? '') === g).map(item)}</optgroup>);
          })()}
        </select>
      );
      break;
    case 'image':
    case 'file':
      input = (
        <div class="upload-field" data-kind={f.type}>
          {f.type === 'image' && <img class="preview" src={v || undefined} alt="" hidden={!v} />}
          <div class="upload-row">
            <input id={id} name={f.name} type="text" value={v} placeholder={f.type === 'image' ? 'Slóð á mynd' : 'Slóð á skjal'} />
            <label class="btn small ghost">Hlaða upp<input type="file" accept={f.type === 'image' ? 'image/*' : '.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,image/*'} hidden /></label>
            <button type="button" class="btn small ghost" data-clear>Fjarlægja</button>
          </div>
        </div>
      );
      break;
    default: {
      const t = { text: 'text', date: 'date', datetime: 'datetime-local', number: 'number', url: 'url', email: 'email' }[f.type] ?? 'text';
      input = <input id={id} name={f.name} type={t} value={v} required={f.required} />;
    }
  }
  return (
    <div class={f.wide || f.type === 'richtext' ? 'field wide' : 'field'}>
      <label for={id}>{f.label}{f.required && <span class="req" aria-hidden="true"> *</span>}</label>
      {input}
      {f.help && <small class="help">{f.help}</small>}
    </div>
  );
};

export const StatusPill: FC<{ status: string }> = ({ status }) => {
  const labels: Record<string, string> = { draft: 'Drög', pending: 'Bíður samþykktar', published: 'Birt', rejected: 'Hafnað' };
  return <span class={'pill ' + status}>{labels[status] ?? status}</span>;
};
