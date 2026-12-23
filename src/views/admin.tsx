import { asset } from '../static';
import type { Child, FC } from 'hono/jsx';
import type { User } from '../lib';
import type { Field } from '../content-types';
import { contentTypes } from '../content-types';
import { Icon, type IconName } from './icons';
import { AREAS } from '../access';

const ROLE_LABEL: Record<string, string> = { admin: 'Stjórnandi', editor: 'Ritstjóri', club: 'Takmarkaður aðgangur' };

export const AdminLayout: FC<{ title: string; user: User | null; active?: string; flash?: string; error?: string; pending?: number; applications?: number; yfirferd?: number | null; features?: Record<string, boolean>; master?: boolean; viewAs?: { current: string; label: string; clubs: { id: number; name: string }[]; master?: boolean }; children?: Child }> = ({ title, user, active, flash, error, pending, applications, yfirferd, features = {}, master, viewAs, children }) => {
  const staff = user && (user.role === 'admin' || user.role === 'editor');
  const link = (href: string, label: string, key: string | string[], badge?: number, icon: IconName = 'file') => (
    <li><a href={href} title={label} class={([] as string[]).concat(key).includes(active ?? '') ? 'on' : ''}><Icon name={icon} /><span class="lbl">{label}</span>{badge ? <span class="badge">{badge}</span> : null}</a></li>
  );
  return (
    <html lang="is">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex" />
        <title>{title} – Vefumsjón Flóru</title>
        <link rel="icon" href="/img/favicon.png" type="image/png" />
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Montserrat:wght@600;700;800&family=Inter:ital,wght@0,400;0,500;0,600;0,700;1,400&display=swap" />
        <link rel="stylesheet" href={asset('/css/admin.css')} />
        <link rel="stylesheet" href={asset('/css/stadlar.css')} />
      </head>
      <body>
        {user ? (
          <div class="admin">
            <aside class="side">
              <a class="side-brand" href="/stjorn"><img src="/img/flora-takn.png" alt="" width="22" /><span class="lbl">Vefumsjón Flóru</span></a>
              <button type="button" class="side-toggle" data-side-toggle aria-expanded="false" aria-label="Opna valmynd" title="Opna valmynd"><Icon name="chevronsRight" /></button>
              <nav>
                {user.areas ? (
                  // Notandi með hlutverk sér aðeins svæði hlutverksins
                  <ul>{AREAS.filter((a) => user.areas!.includes(a.key)).map((a) => link(a.href, a.label, a.key === 'auglysingar' ? ['auglysingar', 'styrktaradilar'] : a.key === 'plontur' ? ['plontur', 'oskalistar'] : a.key, undefined, a.icon))}
                    {yfirferd != null && link('/stjorn/athugasemdir', 'Athugasemdir um vefinn', 'athugasemdir', undefined, 'bulb')}</ul>
                ) : staff ? (
                  // Raðað eftir sömu fjórum hlutum og aðalvalmynd vefsins
                  <>
                    <ul>
                      {link('/stjorn', 'Yfirlit', 'home', user.role === 'admin' ? pending : undefined, 'grid')}
                      {yfirferd != null && link('/stjorn/yfirferd', 'Yfirferð gagna', 'yfirferd', yfirferd, 'clipboard')}
                    </ul>
                    <h3 class="side-h">Plöntur</h3>
                    <ul>
                      {link('/stjorn/plontur', 'Plöntuskrá', 'plontur', undefined, 'leaf')}
                      {link('/stjorn/oskalistar', 'Vinsælast á óskalistum', 'oskalistar', undefined, 'heart')}
                    </ul>
                    <h3 class="side-h">Fréttir</h3>
                    <ul>
                      {link('/stjorn/frettir', 'Fréttir', 'frettir', undefined, 'news')}
                      {link('/stjorn/myndasofn', 'Myndasöfn', 'myndasofn', undefined, 'image')}
                      {link('/stjorn/vidburdir', 'Viðburðir og námskeið', 'vidburdir', undefined, 'calendar')}
                      {(features.samskipti || master) && link('/stjorn/samskipti', features.samskipti ? 'Samskipti' : 'Samskipti (prufa)', 'samskipti', undefined, 'mail')}
                      {features.umsoknir && link('/stjorn/umsoknir', 'Umsóknir', 'umsoknir', applications, 'clipboard')}
                    </ul>
                    <h3 class="side-h">Vefurinn</h3>
                    <ul>
                      {link('/stjorn/sidur', 'Síður og valmynd', 'sidur', undefined, 'layers')}
                      {link('/stjorn/stillingar', 'Forsíða og stillingar', 'stillingar', undefined, 'sliders')}
                      {link('/stjorn/auglysingar', 'Auglýsingar', ['auglysingar', 'styrktaradilar'], undefined, 'star')}
                      {link('/stjorn/skrar', 'Myndir og skjöl', 'skrar', undefined, 'folder')}
                      {link('/stjorn/umferd', 'Umferð', 'umferd', undefined, 'chart')}
                      {user.role === 'admin' && link('/stjorn/notendur', 'Notendur', 'notendur', undefined, 'user')}
                      {user.role === 'admin' && link('/stjorn/adgerdir', 'Aðgerðaskrá', 'adgerdir', undefined, 'clipboard')}
                      {master && link('/stjorn/vaktun', 'Vöktun', 'vaktun', undefined, 'shield')}
                      {master && link('/stjorn/master', 'Master', 'master', undefined, 'shield')}
                    </ul>
                  </>
                ) : (
                  <ul>
                    {link('/stjorn', 'Yfirlit', 'home', undefined, 'grid')}
                    {contentTypes.filter((t) => t.clubSubmit || t.clubOwnRecord || t.clubManage).map((t) =>
                      link(t.clubOwnRecord ? `/stjorn/${t.key}/${user.club_id ?? 0}` : `/stjorn/${t.key}`, t.label, t.key, undefined, t.key === 'frettir' ? 'news' : t.key === 'vidburdir' ? 'calendar' : t.key === 'myndasofn' ? 'image' : 'file'))}
                    {features.samskipti && link('/stjorn/samskipti', 'Samskipti', 'samskipti', undefined, 'mail')}
                    {link('/stjorn/skrar', 'Myndir og skjöl', 'skrar', undefined, 'folder')}
                  </ul>
                )}
              </nav>
              <ul class="side-links side-help">
                {link('/stjorn/hjalp', 'Hjálp og leiðbeiningar', 'hjalp', undefined, 'help')}
              </ul>
            </aside>
            <div class="side-scrim" data-side-toggle hidden></div>
            <div class="main-wrap">
            <header class="topbar">
              <button type="button" class="top-menu" data-side-toggle aria-label="Opna valmynd"><Icon name="menu" /></button>
              {staff && !user.areas ? (
                <form class="top-search" method="get" action="/stjorn/leit" role="search">
                  <Icon name="search" />
                  <label for="top-q" class="sr">Leita</label>
                  <input id="top-q" name="q" type="search" placeholder="Leita" autocomplete="off" data-top-search />
                  <kbd>Ctrl K</kbd>
                </form>
              ) : <span class="top-brand">Vefumsjón Flóru</span>}
              <div class="top-right">
                {viewAs && (
                  <form method="post" action="/stjorn/syn" class="view-as">
                    <label for="syn">Sýn</label>
                    <select id="syn" name="syn" data-autosubmit>
                      <option value="" selected={!viewAs.current}>{viewAs.master ? 'Master' : 'Stjórnandi'}</option>
                      {viewAs.master && <option value="admin" selected={viewAs.current === 'admin'}>Stjórnandi</option>}
                      <option value="editor" selected={viewAs.current === 'editor'}>Ritstjóri</option>
                    </select>
                    <noscript><button class="btn small ghost">Skipta</button></noscript>
                  </form>
                )}
                <a class="top-link" href="/" target="_blank"><Icon name="eye" /><span>Skoða vef</span></a>
                <details class="user-menu">
                  <summary aria-label="Notandi">
                    <span class="side-avatar" aria-hidden="true">{(user.name || user.email).trim().charAt(0).toUpperCase()}</span>
                    <span class="user-name"><strong>{user.name || user.email}</strong><small>{user.roleName ?? ROLE_LABEL[user.role]}</small></span>
                    <Icon name="chevronDown" />
                  </summary>
                  <ul class="user-drop">
                    <li><a href="/stjorn/adgangur"><Icon name="key" />Lykilorð</a></li>
                    <li><a href="/stjorn/hjalp"><Icon name="help" />Hjálp og leiðbeiningar</a></li>
                    <li><form method="post" action="/stjorn/utskra"><button><Icon name="logout" />Skrá út</button></form></li>
                  </ul>
                </details>
              </div>
            </header>
            <main class="main">
              {viewAs?.current && (
                <div class="view-banner" role="status">
                  <span>Þú skoðar vefumsjónina sem <strong>{viewAs.label}</strong>. {viewAs.current === 'admin' ? 'Master-síðan og master-flipar eru faldir' : 'Réttindi eru takmörkuð'} og allar aðgerðir eru skráðar á þig.</span>
                  <form method="post" action="/stjorn/syn" class="inline"><input type="hidden" name="syn" value="" /><button class="btn small">Hætta</button></form>
                </div>
              )}
              {flash && <div class="flash ok" role="status">{flash}</div>}
              {error && <div class="flash err" role="alert">{error}</div>}
              {children}
            </main>
            </div>
          </div>
        ) : (
          <main class="login-main">{children}</main>
        )}
        <script src="https://cdn.jsdelivr.net/npm/tinymce@6.8.5/tinymce.min.js" integrity="sha384-lo8/CN/iRaTSWve/rcVNU06/qOA1Qn47bB4ENNcUQ7tLVBqPca8yRbxhx5ic7UZM" crossorigin="anonymous" referrerpolicy="origin"></script>
        <script src={asset('/js/admin.js')} data-tinymce-is={asset('/js/tinymce-is.js')} data-myticket={features?.myticket ? '1' : undefined}></script>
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

import { type Person, BOARD_ROLES, COACH_ROLES } from '../people';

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
    case 'result':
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
    case 'people': {
      // Einn í hverri línu (staða/hlutverk, nafn, heimilisfang, sími, netfang); nýjar línur úr sniðmáti með JS
      let rows: Person[] = [];
      try { rows = JSON.parse(v || '[]'); } catch { rows = []; }
      const row = (p: Partial<Person>) => (
        <div class="person-row" data-person>
          <label><span>Staða</span><input name="people_role" value={p.role ?? ''} list="person-roles" /></label>
          <label><span>Nafn</span><input name="people_name" value={p.name ?? ''} /></label>
          <label><span>Heimilisfang</span><input name="people_address" value={p.address ?? ''} /></label>
          <label><span>Sími</span><input name="people_phone" type="tel" value={p.phone ?? ''} /></label>
          <label><span>Netfang</span><input name="people_email" type="email" value={p.email ?? ''} /></label>
          <label><span>Hópur</span><input name="people_group" value={p.group ?? ''} placeholder="t.d. Barna- og unglingaráð" list="person-groups" /></label>
          <button type="button" class="btn small danger" data-person-remove>Fjarlægja</button>
        </div>
      );
      input = (
        <div class="people-field" id={id} data-people>
          <datalist id="person-roles" data-roles-stjorn={BOARD_ROLES.join('|')} data-roles-thjalfarar={COACH_ROLES.join('|')}>
            {BOARD_ROLES.map((r) => <option value={r} />)}
          </datalist>
          <datalist id="person-groups">{[...new Set(rows.map((p) => p.group ?? '').filter(Boolean))].map((g) => <option value={g} />)}</datalist>
          <div data-person-list>{rows.map(row)}</div>
          <template data-person-template>{row({})}</template>
          <button type="button" class="btn small ghost" data-person-add>+ Bæta við</button>
        </div>
      );
      break;
    }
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
      input = <input id={id} name={f.name} type={t} value={v} required={f.required} placeholder={f.placeholder} inputmode={f.numeric ? 'numeric' : undefined} />;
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
