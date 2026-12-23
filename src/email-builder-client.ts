// Kubbaritill fyrir fjöldapóst (Samskipti) í anda MailerLite/Mailchimp:
// kubbum bætt við (smellt eða dregið), raðað, stilltir í hliðarstiku og texti skrifaður beint í póstinn.
// Skref útsendingar (Upplýsingar → Viðtakendur → Hönnun → Yfirfara og senda) eru líka stýrð hér.
import {
  type Block, type BlockType, type Design, type EmailContent, type FooterInfo, type NewsItem, type Social, type TemplateKey,
  BLOCK_LABELS, DEFAULT_DESIGN, FEEDS, type FeedType, isFeed, FONTS, SOCIAL_LABELS, TEMPLATES, emptyContent, esc, newBlock, newId, parseContent, renderBlock, renderFooter, templateBlocks,
} from './email-blocks';

// Tákn úr sama safni og src/views/icons.tsx (sömu línur, sama þykkt)
const ICON_PATHS: Record<string, string> = {
  chevronLeft: '<path d="M15 6l-6 6 6 6"/>', chevronRight: '<path d="M9 6l6 6-6 6"/>',
  arrowUp: '<path d="M12 19V5M6.5 10.5L12 5l5.5 5.5"/>', arrowDown: '<path d="M12 5v14M6.5 13.5L12 19l5.5-5.5"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>', undo: '<path d="M9 14L4.5 9.5 9 5"/><path d="M4.5 9.5H15a4.5 4.5 0 010 9h-3"/>',
  redo: '<path d="M15 14l4.5-4.5L15 5"/><path d="M19.5 9.5H9a4.5 4.5 0 000 9h3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  grip: '<circle cx="9" cy="6" r=".9"/><circle cx="15" cy="6" r=".9"/><circle cx="9" cy="12" r=".9"/><circle cx="15" cy="12" r=".9"/><circle cx="9" cy="18" r=".9"/><circle cx="15" cy="18" r=".9"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="1.5"/><path d="M15.5 8.5V6A1.5 1.5 0 0014 4.5H6A1.5 1.5 0 004.5 6v8A1.5 1.5 0 006 15.5h2.5"/>',
};
const ico = (n: string) => `<svg class="icon" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS[n]}</svg>`;

declare const tinymce: any;
type Media = { upload: (f: File) => Promise<string>; pick: (kind: string, done: (url: string) => void) => void };
const media = () => (window as any).hamarMedia as Media | undefined;

const form = document.querySelector<HTMLFormElement>('form.camp-editor');

// ---------- Skref ----------
if (form) {
  const btns = [...form.querySelectorAll<HTMLButtonElement>('[data-step-btn]')];
  const panes = [...form.querySelectorAll<HTMLElement>('[data-step]')];
  const keys = btns.map((b) => b.dataset.stepBtn!);
  const prev = form.querySelector<HTMLButtonElement>('[data-step-prev]');
  const next = form.querySelector<HTMLButtonElement>('[data-step-next]');
  const labels = Object.fromEntries(btns.map((b) => [b.dataset.stepBtn!, b.dataset.label!]));
  const show = (key: string, push = true) => {
    if (!keys.includes(key)) key = keys[0];
    btns.forEach((b) => b.classList.toggle('on', b.dataset.stepBtn === key));
    panes.forEach((p) => { p.hidden = p.dataset.step !== key; });
    const i = keys.indexOf(key);
    if (prev) { prev.hidden = i === 0; prev.innerHTML = i > 0 ? `${ico('chevronLeft')}${esc(labels[keys[i - 1]])}` : ''; }
    if (next) { next.hidden = i === keys.length - 1; next.innerHTML = i < keys.length - 1 ? `Áfram: ${esc(labels[keys[i + 1]])}${ico('chevronRight')}` : ''; }
    form.classList.toggle('camp-wide', key === 'honnun');
    if (push) history.replaceState(null, '', '#' + key);
    form.dispatchEvent(new CustomEvent('camp-step', { detail: key }));
    if (push) window.scrollTo({ top: 0 });
  };
  btns.forEach((b) => b.addEventListener('click', () => show(b.dataset.stepBtn!)));
  prev?.addEventListener('click', () => show(keys[Math.max(0, keys.indexOf(currentStep()) - 1)]));
  next?.addEventListener('click', () => show(keys[Math.min(keys.length - 1, keys.indexOf(currentStep()) + 1)]));
  form.querySelectorAll<HTMLElement>('[data-goto]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); show(a.dataset.goto!); }));
  const currentStep = () => btns.find((b) => b.classList.contains('on'))?.dataset.stepBtn ?? keys[0];
  show(location.hash.slice(1) || form.dataset.startStep || keys[0], false);

  // Senda núna eða tímasetja
  const sendBtn = form.querySelector<HTMLButtonElement>('[data-send]');
  const whenAt = form.querySelector<HTMLElement>('[data-when-at]');
  const atInput = whenAt?.querySelector<HTMLInputElement>('input');
  const locked = atInput?.disabled ?? true;
  const pad = (n: number) => String(n).padStart(2, '0');
  const localIso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const syncWhen = () => {
    const later = form.querySelector<HTMLInputElement>('[name=when][value=later]')?.checked ?? false;
    if (whenAt) whenAt.hidden = !later;
    if (atInput) {
      atInput.required = later;
      if (!locked) atInput.disabled = !later;
      atInput.min = localIso(new Date(Date.now() + 5 * 60000));
      if (later && !atInput.value) { const d = new Date(Date.now() + 3600000); d.setMinutes(0); atInput.value = localIso(d); }
    }
    if (sendBtn) {
      sendBtn.textContent = (later ? sendBtn.dataset.laterLabel : sendBtn.dataset.nowLabel) ?? sendBtn.textContent;
      const at = later && atInput?.value ? new Date(atInput.value).toLocaleString('is-IS', { dateStyle: 'long', timeStyle: 'short' }) : '';
      sendBtn.dataset.confirmClick = later ? `Tímasetja sendingu ${at}?` : `Senda núna á ${sendBtn.dataset.count ?? ''} viðtakendur?`;
      sendBtn.dataset.confirmOk = later ? 'Tímasetja' : 'Senda';
    }
  };
  form.querySelectorAll<HTMLInputElement>('[name=when]').forEach((r) => r.addEventListener('change', syncWhen));
  atInput?.addEventListener('change', syncWhen);
  syncWhen();

  // Forskoðun í síðasta skrefi: tölva / sími
  const frame = form.querySelector<HTMLIFrameElement>('.camp-preview');
  // Yfirlitið í síðasta skrefi er reiknað á þjóninum: ef eitthvað breyttist er vistað og síðan endurhlaðin
  let dirty = false;
  form.addEventListener('input', () => { dirty = true; });
  form.addEventListener('change', () => { dirty = true; });
  form.addEventListener('camp-step', async (e) => {
    if ((e as CustomEvent).detail !== 'senda' || !frame) return;
    if (dirty && !form.querySelector<HTMLInputElement>('[name=subject]')?.disabled) {
      form.classList.add('busy');
      await (window as any).hamarCampSave?.();
      location.reload();
      return;
    }
    frame.src = frame.dataset.src + '?t=' + Date.now();
  });
  // Síðan opnuð beint á síðasta skrefinu (t.d. eftir prufupóst): sýnishornið hlaðið strax
  if (frame && currentStep() === 'senda') frame.src = frame.dataset.src + '?t=' + Date.now();
  form.querySelectorAll<HTMLButtonElement>('[data-preview-device]').forEach((b) => b.addEventListener('click', () => {
    form.querySelectorAll('[data-preview-device]').forEach((x) => x.classList.toggle('on', x === b));
    frame?.classList.toggle('mobile', b.dataset.previewDevice === 'simi');
  }));
}

// ---------- Kubbaritill ----------
const root = document.querySelector<HTMLElement>('[data-eb]');
const input = document.querySelector<HTMLInputElement>('[data-eb-input]');
if (root && input) builder(root, input);

function builder(root: HTMLElement, input: HTMLInputElement) {
  const disabled = root.dataset.disabled === '1';
  const unit = root.dataset.unit || 'Flóra';
  const social: Social = JSON.parse(root.dataset.social || '{}');
  const ctx = { unit, social };
  let state: EmailContent = parseContent(input.value) ?? emptyContent();
  let selected: string | null = null;
  let side: 'blocks' | 'design' = 'blocks';
  let mobile = false;
  const feeds: Partial<Record<FeedType, NewsItem[]>> = {};
  const feedUrl: Record<FeedType, string | undefined> = { news: root.dataset.newsUrl, events: root.dataset.eventsUrl, results: root.dataset.resultsUrl };
  let editor: any = null;

  // Afturkalla / endurgera
  const past: string[] = [];
  const future: string[] = [];
  let last = JSON.stringify(state);
  let typingTimer = 0;

  const loadFeed = async (t: FeedType) => {
    if (feeds[t]) return feeds[t]!;
    try { feeds[t] = await (await fetch(feedUrl[t]!, { credentials: 'same-origin' })).json(); } catch { feeds[t] = []; }
    // Úrslit sem voru valin áður en staðan fylgdi með (eða staðan hefur breyst) fá nýjustu stöðuna af vefnum
    const byHref = new Map(feeds[t]!.map((n) => [n.href, n.score ?? '']));
    let changed = false;
    for (const b of state.blocks) if (b.type === t) for (const n of (b.items as NewsItem[]) ?? []) {
      const sc = byHref.get(n.href);
      if (sc !== undefined && sc !== (n.score ?? '')) { n.score = sc || undefined; changed = true; }
    }
    if (changed) commit();
    return feeds[t]!;
  };
  const loadNews = () => loadFeed('news');

  /** Vistar breytingu: uppfærir falda reitinn (sjálfvirk vistun sér um rest) og sögu */
  function commit(opts: { render?: boolean; typing?: boolean } = {}) {
    const now = JSON.stringify(state);
    if (now !== last) {
      if (!opts.typing || !typingTimer) { past.push(last); if (past.length > 60) past.shift(); future.length = 0; }
      last = now;
      input.value = now;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    if (opts.typing) { clearTimeout(typingTimer); typingTimer = window.setTimeout(() => { typingTimer = 0; }, 800); }
    if (opts.render !== false) render();
    updateUndo();
  }
  function restore(json: string) {
    stopEditing();
    state = parseContent(json) ?? emptyContent();
    last = json;
    input.value = json;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    if (selected && !state.blocks.some((b) => b.id === selected)) selected = null;
    render();
    updateUndo();
  }

  // ---------- Grind ----------
  root.innerHTML = `
    <aside class="eb-side">
      <div class="eb-side-tabs" role="tablist">
        <button type="button" data-side="blocks" class="on">Efni</button>
        <button type="button" data-side="design">Hönnun</button>
      </div>
      <div class="eb-side-body"></div>
    </aside>
    <div class="eb-stage">
      <div class="eb-toolbar">
        <div class="eb-tb-group">
          <button type="button" class="eb-icon" data-undo title="Afturkalla (Ctrl+Z)" aria-label="Afturkalla">${ico('undo')}</button>
          <button type="button" class="eb-icon" data-redo title="Endurgera (Ctrl+Y)" aria-label="Endurgera">${ico('redo')}</button>
        </div>
        <div class="eb-tb-group eb-device" role="group" aria-label="Skjástærð">
          <button type="button" data-device="tolva" class="on">Tölva</button>
          <button type="button" data-device="simi">Sími</button>
        </div>
        <button type="button" class="eb-link" data-templates>Sniðmát</button>
      </div>
      <div class="eb-canvas"><div class="eb-paper"><div class="eb-mail"></div><div class="eb-footer"></div></div></div>
    </div>`;
  const sideBody = root.querySelector<HTMLElement>('.eb-side-body')!;
  const paper = root.querySelector<HTMLElement>('.eb-paper')!;
  const mail = root.querySelector<HTMLElement>('.eb-mail')!;
  const footer = root.querySelector<HTMLElement>('.eb-footer')!;
  const footerInfo: FooterInfo = JSON.parse(root.dataset.footer || '{}');
  const renderFooterBox = () => {
    const d = state.design;
    footer.innerHTML = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${renderFooter({ ...footerInfo, unsubUrl: '#' }, FONTS[d.font]?.[1] ?? '', '', d.radius)}</table><small>Fastur fótur sem bætist alltaf neðst</small>`;
  };
  const sources = document.querySelector<HTMLElement>('.eb-sources');

  root.querySelectorAll<HTMLButtonElement>('[data-side]').forEach((b) => b.addEventListener('click', () => {
    side = b.dataset.side as typeof side;
    if (side === 'design') { select(null, false); render(); } else renderSide();
  }));
  root.querySelectorAll<HTMLButtonElement>('[data-device]').forEach((b) => b.addEventListener('click', () => {
    mobile = b.dataset.device === 'simi';
    root.querySelectorAll('[data-device]').forEach((x) => x.classList.toggle('on', x === b));
    renderCanvas();
  }));
  root.querySelector('[data-undo]')!.addEventListener('click', () => { if (past.length) { future.push(last); restore(past.pop()!); } });
  root.querySelector('[data-redo]')!.addEventListener('click', () => { if (future.length) { past.push(last); restore(future.pop()!); } });
  root.querySelector('[data-templates]')!.addEventListener('click', () => { select(null, false); showGallery = true; render(); });
  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || root.closest('[hidden]') || editor || (e.target as HTMLElement).closest('input,textarea,[contenteditable=true]')) return;
    if (e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); (root.querySelector('[data-undo]') as HTMLButtonElement).click(); }
    if (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey)) { e.preventDefault(); (root.querySelector('[data-redo]') as HTMLButtonElement).click(); }
  });
  function updateUndo() {
    (root.querySelector('[data-undo]') as HTMLButtonElement).disabled = disabled || !past.length;
    (root.querySelector('[data-redo]') as HTMLButtonElement).disabled = disabled || !future.length;
  }

  let showGallery = state.blocks.length === 0;

  function render() { renderCanvas(); renderSide(); }

  // ---------- Strigi ----------
  function renderCanvas() {
    stopEditing();
    const d = state.design;
    paper.style.background = d.bg;
    paper.classList.toggle('eb-mobile', mobile);
    mail.style.background = d.content;
    mail.style.borderRadius = `${d.radius}px ${d.radius}px 0 0`;
    renderFooterBox();
    mail.style.fontFamily = FONTS[d.font]?.[1] ?? '';
    mail.style.setProperty('--eb-accent', d.accent);
    footer.style.fontFamily = FONTS[d.font]?.[1] ?? '';
    if (showGallery || !state.blocks.length) { mail.innerHTML = gallery(); bindGallery(); return; }
    const gap = (i: number) => disabled ? '' : `<div class="eb-gap"><button type="button" class="eb-ins" data-insert="${i}" title="Bæta við kubbi hér" aria-label="Bæta við kubbi hér">${ico('plus')}</button></div>`;
    mail.innerHTML = state.blocks.map((b, i) => (i > 0 ? gap(i) : '') + `
      <div class="eb-block${b.id === selected ? ' sel' : ''}" data-id="${b.id}">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${renderBlock(b, d, { site: '', editor: true })}</table>
        <span class="eb-tag">${BLOCK_LABELS[b.type]}</span>
        ${disabled ? '' : `<div class="eb-tools">
          <button type="button" class="eb-handle" draggable="true" title="Draga til að færa" aria-label="Færa">${ico('grip')}</button>
          <button type="button" data-act="up" title="Færa upp" aria-label="Færa upp">${ico('arrowUp')}</button>
          <button type="button" data-act="down" title="Færa niður" aria-label="Færa niður">${ico('arrowDown')}</button>
          <button type="button" data-act="dup" title="Afrita" aria-label="Afrita">${ico('copy')}</button>
          <button type="button" data-act="del" title="Eyða" aria-label="Eyða">${ico('close')}</button>
        </div>`}
      </div>`).join('') + (disabled ? '' : `<button type="button" class="eb-add-end" data-insert="${state.blocks.length}">${ico('plus')}Bæta við kubbi</button>`);
    if (selected) startEditing(selected);
  }

  function gallery() {
    return `<div class="eb-gallery">
      <h3>Veldu sniðmát</h3>
      <p class="muted">Byrjaðu á tilbúnu útliti og breyttu svo textanum, myndunum og litunum. ${state.blocks.length ? '<strong>Núverandi efni verður skipt út.</strong>' : ''}</p>
      <div class="eb-tpls">${TEMPLATES.map((t) => `<button type="button" class="eb-tpl" data-tpl="${t.key}"${disabled ? ' disabled' : ''}>${tplThumb(t.key)}<strong>${t.label}</strong><span>${t.help}</span></button>`).join('')}</div>
      <div class="eb-gallery-src"></div>
      ${state.blocks.length ? '<p><button type="button" class="btn small ghost" data-close-gallery>Hætta við</button></p>' : ''}
    </div>`;
  }
  function bindGallery() {
    if (sources) { mail.querySelector('.eb-gallery-src')!.append(sources); sources.hidden = false; }
    mail.querySelectorAll<HTMLButtonElement>('[data-tpl]').forEach((b) => b.addEventListener('click', async () => {
      const ask = (window as unknown as { askConfirm?: (m: string) => Promise<boolean> }).askConfirm ?? ((m: string) => Promise.resolve(confirm(m)));
      if (state.blocks.length && !(await ask('Skipta út núverandi efni fyrir sniðmátið?'))) return;
      const key = b.dataset.tpl as TemplateKey;
      const items = key === 'frettabref' ? (await loadNews()).slice(0, 3) : [];
      state.blocks = templateBlocks(key, { ...ctx, news: items });
      showGallery = false;
      select(null, false);
      commit();
    }));
    mail.querySelector('[data-close-gallery]')?.addEventListener('click', () => { showGallery = false; render(); });
  }

  // Smellir á striga: velja kubb, aðgerðir
  mail.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    if (t.closest('.eb-gallery')) return;
    const a = t.closest('a');
    if (a && !t.closest('.mce-content-body')) e.preventDefault();
    const ins = t.closest<HTMLElement>('[data-insert]');
    if (ins) { e.stopPropagation(); openPicker(ins, Number(ins.dataset.insert)); return; }
    const blockEl = t.closest<HTMLElement>('.eb-block');
    if (!blockEl) return;
    const id = blockEl.dataset.id!;
    const act = t.closest<HTMLElement>('[data-act]')?.dataset.act;
    if (act) { e.stopPropagation(); action(id, act); return; }
    if (id !== selected) select(id);
  });

  // Valmynd með kubbategundum sem opnast við „+“ (milli kubba eða neðst) og setur kubbinn inn á þeim stað
  const picker = document.createElement('div');
  picker.className = 'eb-picker';
  picker.hidden = true;
  picker.setAttribute('role', 'menu');
  document.body.append(picker);
  let pickerAt = 0, pickerFrom: HTMLElement | null = null;
  function closePicker() { picker.hidden = true; pickerFrom?.setAttribute('aria-expanded', 'false'); pickerFrom = null; }
  function openPicker(btn: HTMLElement, at: number) {
    if (!picker.hidden && pickerFrom === btn) { closePicker(); return; }
    pickerAt = at; pickerFrom = btn;
    btn.setAttribute('aria-expanded', 'true');
    picker.innerHTML = `<p class="eb-hint">Veldu kubb til að setja inn hér</p><div class="eb-tiles">${ORDER.map((t) => `<button type="button" class="eb-tile" role="menuitem" data-pick="${t}">${icon(t)}<span>${BLOCK_LABELS[t]}</span></button>`).join('')}</div>`;
    picker.hidden = false;
    placePicker();
    picker.querySelector<HTMLButtonElement>('[data-pick]')?.focus({ preventScroll: true });
  }
  function placePicker() {
    if (!pickerFrom) return;
    if (!pickerFrom.isConnected) { closePicker(); return; }
    const r = pickerFrom.getBoundingClientRect();
    const spaceBelow = window.innerHeight - r.bottom - 14, spaceAbove = r.top - 14;
    picker.style.maxHeight = '';
    const w = picker.offsetWidth, full = picker.scrollHeight;
    const below = spaceBelow >= full || spaceBelow >= spaceAbove;
    picker.style.maxHeight = `${Math.max(160, Math.min(full, below ? spaceBelow : spaceAbove))}px`;
    const h = picker.offsetHeight;
    picker.style.left = `${Math.max(8, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 8))}px`;
    picker.style.top = `${Math.max(8, below ? r.bottom + 6 : r.top - h - 6)}px`;
  }
  picker.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-pick]');
    if (!b) return;
    closePicker();
    insert(b.dataset.pick as BlockType, pickerAt);
  });
  document.addEventListener('click', (e) => { if (!picker.hidden && !picker.contains(e.target as Node) && !(e.target as HTMLElement).closest('[data-insert]')) closePicker(); });
  window.addEventListener('scroll', () => { if (!picker.hidden) placePicker(); }, { passive: true, capture: true });
  window.addEventListener('resize', () => { if (!picker.hidden) placePicker(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !picker.hidden) { const f = pickerFrom; closePicker(); f?.focus(); } });

  function action(id: string, act: string) {
    const i = state.blocks.findIndex((b) => b.id === id);
    if (i < 0) return;
    if (act === 'up' && i > 0) [state.blocks[i - 1], state.blocks[i]] = [state.blocks[i], state.blocks[i - 1]];
    else if (act === 'down' && i < state.blocks.length - 1) [state.blocks[i + 1], state.blocks[i]] = [state.blocks[i], state.blocks[i + 1]];
    else if (act === 'dup') { const copy = { ...structuredClone(state.blocks[i]), id: newId() }; state.blocks.splice(i + 1, 0, copy); selected = copy.id; }
    else if (act === 'del') { state.blocks.splice(i, 1); if (selected === id) selected = null; }
    commit();
  }

  function select(id: string | null, rerender = true) {
    selected = id;
    if (id) { side = 'blocks'; showGallery = false; }
    if (rerender) render();
  }

  function insert(type: BlockType, at?: number) {
    const b = newBlock(type, ctx);
    if (at === undefined) {
      const i = selected ? state.blocks.findIndex((x) => x.id === selected) : -1;
      at = i >= 0 ? i + 1 : state.blocks.length;
    }
    state.blocks.splice(at, 0, b);
    selected = b.id;
    showGallery = false;
    commit();
    mail.querySelector(`[data-id="${b.id}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    if (isFeed(type)) loadFeed(type).then((n) => { if (!b.items.length && n.length) { b.items = n.slice(0, 3); commit(); } });
  }

  // ---------- Bein textavinnsla ----------
  function startEditing(id: string) {
    if (disabled) return;
    const b = state.blocks.find((x) => x.id === id);
    const el = mail.querySelector<HTMLElement>(`[data-id="${id}"] [data-edit]`);
    if (!b || !el) return;
    if (el.dataset.edit === 'text' || el.dataset.edit === 'title') {
      const key = el.dataset.edit;
      el.contentEditable = 'true';
      el.spellcheck = true;
      if (key === 'title' && !b.title) { el.textContent = ''; el.style.opacity = ''; }
      el.addEventListener('input', () => { b[key] = (el.textContent ?? '').trim(); commit({ render: false, typing: true }); });
      el.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); el.blur(); } });
      return;
    }
    if (typeof tinymce === 'undefined') { el.contentEditable = 'true'; el.addEventListener('input', () => { b.html = el.innerHTML; commit({ render: false, typing: true }); }); return; }
    tinymce.init({
      target: el, inline: true, menubar: false, branding: false, promotion: false, license_key: 'gpl',
      language: 'is_IS', language_url: document.querySelector<HTMLScriptElement>('script[data-tinymce-is]')?.dataset.tinymceIs || '/js/tinymce-is.js',
      plugins: 'link lists autolink', toolbar: 'blocks | bold italic underline forecolor | link | bullist numlist | alignleft aligncenter alignright | removeformat',
      block_formats: 'Málsgrein=p; Millifyrirsögn=h3', convert_urls: false, relative_urls: false, entity_encoding: 'raw', link_default_target: '',
      fixed_toolbar_container_target: undefined, toolbar_mode: 'wrap',
      setup: (ed: any) => {
        editor = ed;
        const sync = () => { b.html = ed.getContent(); commit({ render: false, typing: true }); };
        ed.on('input change undo redo keyup', sync);
      },
    });
  }
  function stopEditing() {
    if (editor) { try { editor.remove(); } catch { /* þegar fjarlægður */ } editor = null; }
  }

  // ---------- Draga og sleppa ----------
  const drop = document.createElement('div');
  drop.className = 'eb-drop';
  let dragId: string | null = null;
  let dragType: BlockType | null = null;
  const dropIndex = (y: number) => {
    const els = [...mail.querySelectorAll<HTMLElement>('.eb-block')];
    for (let i = 0; i < els.length; i++) { const r = els[i].getBoundingClientRect(); if (y < r.top + r.height / 2) return i; }
    return els.length;
  };
  root.addEventListener('dragstart', (e) => {
    const t = e.target as HTMLElement;
    const tile = t.closest<HTMLElement>('[data-new]');
    const handle = t.closest<HTMLElement>('.eb-handle');
    if (tile) { dragType = tile.dataset.new as BlockType; e.dataTransfer!.setData('text/plain', 'ny'); e.dataTransfer!.effectAllowed = 'copy'; }
    else if (handle) {
      const el = handle.closest<HTMLElement>('.eb-block')!;
      dragId = el.dataset.id!;
      e.dataTransfer!.setData('text/plain', 'faera');
      e.dataTransfer!.setDragImage(el, 20, 20);
      e.dataTransfer!.effectAllowed = 'move';
      stopEditing();
      el.classList.add('dragging');
    }
  });
  mail.addEventListener('dragover', (e) => {
    if (!dragId && !dragType) return;
    e.preventDefault();
    const i = dropIndex(e.clientY);
    const els = mail.querySelectorAll('.eb-block');
    if (i < els.length) els[i].before(drop); else (els[els.length - 1] ?? mail).after(drop);
    if (!els.length) mail.prepend(drop);
  });
  mail.addEventListener('drop', (e) => {
    if (!dragId && !dragType) return;
    e.preventDefault();
    const i = dropIndex(e.clientY);
    if (dragType) insert(dragType, i);
    else if (dragId) {
      const from = state.blocks.findIndex((b) => b.id === dragId);
      const [b] = state.blocks.splice(from, 1);
      state.blocks.splice(i > from ? i - 1 : i, 0, b);
      selected = b.id;
      commit();
    }
    endDrag();
  });
  const endDrag = () => { dragId = null; dragType = null; drop.remove(); mail.querySelectorAll('.dragging').forEach((x) => x.classList.remove('dragging')); };
  root.addEventListener('dragend', endDrag);
  mail.addEventListener('dragleave', (e) => { if (!mail.contains(e.relatedTarget as Node)) drop.remove(); });

  // ---------- Hliðarstika ----------
  const ICONS: Record<BlockType, string> = {
    header: '<rect x="3" y="4" width="18" height="6" rx="1"/><path d="M3 14h18M3 18h12"/>',
    heading: '<path d="M6 4v16M18 4v16M6 12h12"/>',
    text: '<path d="M4 6h16M4 10h16M4 14h16M4 18h10"/>',
    image: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-8 8"/>',
    button: '<rect x="3" y="8" width="18" height="8" rx="4"/><path d="M9 12h6"/>',
    divider: '<path d="M3 12h18"/>',
    spacer: '<path d="M12 4v16M8 8l4-4 4 4M8 16l4 4 4-4"/>',
    imageText: '<rect x="3" y="6" width="8" height="12" rx="1"/><path d="M14 8h7M14 12h7M14 16h5"/>',
    news: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 8h6M7 12h10M7 16h10"/>',
    events: '<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
    results: '<path d="M8 4h8v4a4 4 0 01-8 0zM8 6H5a3 3 0 003 4M16 6h3a3 3 0 01-3 4M12 12v4M8.5 20h7M10 16h4v4h-4z"/>',
    social: '<circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="m8 11 8-4M8 13l8 4"/>',
  };
  const icon = (t: BlockType) => `<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${ICONS[t]}</svg>`;
  const ORDER: BlockType[] = ['heading', 'text', 'image', 'button', 'imageText', 'news', 'events', 'results', 'divider', 'spacer', 'social', 'header'];

  function renderSide() {
    root.querySelectorAll('[data-side]').forEach((b) => b.classList.toggle('on', (b as HTMLElement).dataset.side === side));
    const b = selected ? state.blocks.find((x) => x.id === selected) : null;
    if (side === 'design') sideBody.innerHTML = designPanel();
    else if (b) sideBody.innerHTML = blockPanel(b);
    else sideBody.innerHTML = `<div class="eb-palette">
        <p class="eb-hint">Smelltu á kubb eða dragðu hann á póstinn.</p>
        <div class="eb-tiles">${ORDER.map((t) => `<button type="button" class="eb-tile" data-new="${t}" draggable="${!disabled}"${disabled ? ' disabled' : ''}>${icon(t)}<span>${BLOCK_LABELS[t]}</span></button>`).join('')}</div>
      </div>`;
    bindSide(b ?? null);
  }

  const field = (label: string, html: string, help = '') => `<label class="eb-field"><span>${label}</span>${html}${help ? `<small>${help}</small>` : ''}</label>`;
  const text = (k: string, v: string, ph = '') => `<input type="text" data-k="${k}" value="${esc(v)}" placeholder="${esc(ph)}"${disabled ? ' disabled' : ''}>`;
  const select2 = (k: string, v: string, opts: [string, string][]) => `<select data-k="${k}"${disabled ? ' disabled' : ''}>${opts.map(([o, l]) => `<option value="${o}"${o === v ? ' selected' : ''}>${l}</option>`).join('')}</select>`;
  const colorIn = (k: string, v: string, fallback: string) => `<span class="eb-color"><input type="color" data-k="${k}" value="${v || fallback}"${disabled ? ' disabled' : ''}>${v !== undefined ? `<button type="button" class="eb-link" data-reset="${k}">Sjálfgefið</button>` : ''}</span>`;
  const imageIn = (k: string, v: string) => `<div class="eb-image">
      ${v ? `<img src="${esc(v)}" alt="">` : '<div class="eb-image-empty">Engin mynd</div>'}
      <div class="eb-image-row">
        <label class="btn small ghost">Hlaða upp<input type="file" accept="image/*" data-upload="${k}" hidden${disabled ? ' disabled' : ''}></label>
        <button type="button" class="btn small ghost" data-pick="${k}"${disabled ? ' disabled' : ''}>Úr myndasafni</button>
        ${v ? `<button type="button" class="eb-link" data-clear="${k}">Fjarlægja</button>` : ''}
      </div>
      <input type="text" data-k="${k}" value="${esc(v)}" placeholder="Eða slóð á mynd"${disabled ? ' disabled' : ''}>
    </div>`;
  const ALIGN: [string, string][] = [['left', 'Vinstri'], ['center', 'Miðja'], ['right', 'Hægri']];

  function blockPanel(b: Block) {
    const head = `<div class="eb-panel-head">
        <button type="button" class="eb-link" data-back>${ico('chevronLeft')}Allir kubbar</button>
        <h3>${BLOCK_LABELS[b.type]}</h3>
        ${disabled ? '' : `<div class="eb-panel-acts"><button type="button" class="btn small ghost" data-act-side="dup">Afrita</button><button type="button" class="btn small ghost danger" data-act-side="del">Eyða</button></div>`}
      </div>`;
    let body = '';
    switch (b.type) {
      case 'header': body = field('Texti', text('title', b.title)) + field('Merki', imageIn('logo', b.logo), 'Ferningslaga PNG eða JPG. SVG birtist ekki í öllum póstforritum.') + field('Jöfnun', select2('align', b.align, ALIGN.slice(0, 2))) + field('Bakgrunnslitur', colorIn('bg', b.bg, state.design.accent), 'Sjálfgefið er aðallitur póstsins.'); break;
      case 'heading': body = '<p class="eb-hint">Smelltu á fyrirsögnina í póstinum til að breyta textanum.</p>' + field('Texti', text('text', b.text)) + field('Stærð', select2('size', b.size, [['h1', 'Stór'], ['h2', 'Miðlungs']])) + field('Jöfnun', select2('align', b.align, ALIGN)); break;
      case 'text': body = '<p class="eb-hint">Skrifaðu beint í póstinn. Tækjastika birtist fyrir ofan textann: feitletrun, tenglar, listar, litir og jöfnun.</p>'; break;
      case 'image': body = field('Mynd', imageIn('src', b.src), 'Best 1200 px á breidd.') + field('Lýsing (alt-texti)', text('alt', b.alt, 'Fyrir skjálesara og ef mynd birtist ekki')) + field('Tengill (valfrjálst)', text('href', b.href, 'https://')) + `<label class="eb-check"><input type="checkbox" data-k="full"${b.full ? ' checked' : ''}${disabled ? ' disabled' : ''}> Ná út að jöðrum póstsins</label>`; break;
      case 'button': body = field('Texti á hnappi', text('text', b.text)) + field('Tengill', text('href', b.href, 'https://')) + field('Jöfnun', select2('align', b.align, ALIGN)) + field('Litur', colorIn('color', b.color, state.design.accent)); break;
      case 'divider': body = '<p class="eb-hint">Þunn lína sem skilur að hluta póstsins.</p>'; break;
      case 'spacer': body = field(`Hæð: <b data-out>${b.height}</b> px`, `<input type="range" min="8" max="120" step="4" data-k="height" value="${b.height}"${disabled ? ' disabled' : ''}>`); break;
      case 'imageText': body = '<p class="eb-hint">Smelltu á textann í póstinum til að breyta honum. Í síma færist textinn undir myndina.</p>' + field('Mynd', imageIn('src', b.src)) + field('Lýsing (alt-texti)', text('alt', b.alt)) + field('Tengill á mynd (valfrjálst)', text('href', b.href, 'https://')) + field('Mynd', select2('side', b.side, [['left', 'Vinstra megin'], ['right', 'Hægra megin']])); break;
      case 'news': case 'events': case 'results': body = field('Fyrirsögn', text('title', b.title ?? '', 'Engin fyrirsögn'), 'Má líka skrifa beint í póstinn. Tómt = engin fyrirsögn.') + `<p class="eb-hint">${FEEDS[b.type as FeedType].hint}</p>
        <ol class="eb-news">${(b.items as NewsItem[]).map((n, i) => `<li><span>${esc(n.title)}${n.score ? ` <strong>${esc(n.score)}</strong>` : ''}</span>${disabled ? '' : `<span class="eb-news-acts"><button type="button" class="eb-icon" data-news-up="${i}" aria-label="Upp">${ico('arrowUp')}</button><button type="button" class="eb-icon" data-news-del="${i}" aria-label="Fjarlægja">${ico('close')}</button></span>`}</li>`).join('')}</ol>
        ${disabled ? '' : `<label class="eb-field"><span>${FEEDS[b.type as FeedType].pick}</span><select data-news-add><option value="">Sæki af vefnum …</option></select></label>
        <button type="button" class="btn small ghost" data-news-latest>${FEEDS[b.type as FeedType].latest}</button>`}`; break;
      case 'social': body = '<p class="eb-hint">Tenglar á samfélagsmiðla. Tómir reitir birtast ekki.</p>' + SOCIAL_LABELS.map(([k, l]) => field(l, text('links.' + k, b.links?.[k] ?? '', 'https://'))).join('') + field('Jöfnun', select2('align', b.align, ALIGN.slice(0, 2))); break;
    }
    return head + `<div class="eb-panel-body">${body}</div>`;
  }

  function designPanel() {
    const d = state.design;
    const c = (k: keyof Design, label: string) => field(label, `<span class="eb-color"><input type="color" data-d="${k}" value="${d[k]}"${disabled ? ' disabled' : ''}></span>`);
    return `<div class="eb-panel-body">
      <p class="eb-hint">Útlit alls póstsins. Hnappar, haus og tenglar fá aðallitinn nema annað sé valið í kubbnum.</p>
      ${c('accent', 'Aðallitur')}${c('text', 'Textalitur')}${c('content', 'Litur á pósti')}${c('bg', 'Bakgrunnur')}
      ${field('Letur', `<select data-d="font"${disabled ? ' disabled' : ''}>${Object.entries(FONTS).map(([k, [l, f]]) => `<option value="${k}" style="font-family:${f}"${k === d.font ? ' selected' : ''}>${l}</option>`).join('')}</select>`)}
      <label class="eb-check"><input type="checkbox" data-d="radius"${d.radius ? ' checked' : ''}${disabled ? ' disabled' : ''}> Rúnuð horn</label>
      <button type="button" class="eb-link" data-design-reset${disabled ? ' disabled' : ''}>Endurstilla liti Flóru</button>
    </div>`;
  }

  function bindSide(b: Block | null) {
    sideBody.querySelector('[data-back]')?.addEventListener('click', () => select(null));
    sideBody.querySelectorAll<HTMLButtonElement>('[data-new]').forEach((t) => t.addEventListener('click', () => insert(t.dataset.new as BlockType)));
    sideBody.querySelectorAll<HTMLButtonElement>('[data-act-side]').forEach((x) => x.addEventListener('click', () => b && action(b.id, x.dataset.actSide!)));
    if (b) {
      const set = (k: string, v: unknown) => { if (k.startsWith('links.')) { b.links = { ...(b.links ?? {}), [k.slice(6)]: v }; } else b[k] = v; };
      sideBody.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-k]').forEach((el) => {
        const k = el.dataset.k!;
        const isText = el instanceof HTMLInputElement && el.type === 'text';
        el.addEventListener(isText ? 'input' : el instanceof HTMLInputElement && el.type === 'range' ? 'input' : 'change', () => {
          const v = el instanceof HTMLInputElement && el.type === 'checkbox' ? el.checked : el instanceof HTMLInputElement && el.type === 'range' ? Number(el.value) : el.value;
          set(k, v);
          if (k === 'height') sideBody.querySelector('[data-out]')!.textContent = String(v);
          // Textareitir: uppfæra aðeins strigann (hliðarstikan helst svo bendillinn tapist ekki)
          if (isText || k === 'height') { commit({ render: false, typing: true }); renderCanvas(); }
          else commit();
        });
      });
      sideBody.querySelectorAll<HTMLButtonElement>('[data-reset]').forEach((x) => x.addEventListener('click', () => { set(x.dataset.reset!, ''); commit(); }));
      sideBody.querySelectorAll<HTMLButtonElement>('[data-clear]').forEach((x) => x.addEventListener('click', () => { set(x.dataset.clear!, ''); commit(); }));
      sideBody.querySelectorAll<HTMLButtonElement>('[data-pick]').forEach((x) => x.addEventListener('click', () => media()?.pick('image', (url) => { set(x.dataset.pick!, url); commit(); })));
      sideBody.querySelectorAll<HTMLInputElement>('[data-upload]').forEach((x) => x.addEventListener('change', async () => {
        const f = x.files?.[0];
        if (!f || !media()) return;
        const box = x.closest('.eb-image')!;
        box.classList.add('busy');
        try { set(x.dataset.upload!, await media()!.upload(f)); commit(); } catch (err) { alert((err as Error).message); box.classList.remove('busy'); }
      }));
      if (isFeed(b.type)) bindNews(b);
    }
    sideBody.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-d]').forEach((el) => el.addEventListener(el instanceof HTMLInputElement && el.type === 'color' ? 'input' : 'change', () => {
      const k = el.dataset.d as keyof Design;
      (state.design as any)[k] = el instanceof HTMLInputElement && el.type === 'checkbox' ? (el.checked ? 8 : 0) : el.value;
      commit({ render: false, typing: el instanceof HTMLInputElement && el.type === 'color' });
      renderCanvas();
    }));
    sideBody.querySelector('[data-design-reset]')?.addEventListener('click', () => { state.design = { ...DEFAULT_DESIGN }; commit(); });
  }

  async function bindNews(b: Block) {
    sideBody.querySelectorAll<HTMLButtonElement>('[data-news-del]').forEach((x) => x.addEventListener('click', () => { b.items.splice(Number(x.dataset.newsDel), 1); commit(); }));
    sideBody.querySelectorAll<HTMLButtonElement>('[data-news-up]').forEach((x) => x.addEventListener('click', () => {
      const i = Number(x.dataset.newsUp);
      if (i > 0) [b.items[i - 1], b.items[i]] = [b.items[i], b.items[i - 1]];
      commit();
    }));
    const sel = sideBody.querySelector<HTMLSelectElement>('[data-news-add]');
    const list = await loadFeed(b.type as FeedType);
    if (sel && sel.isConnected) {
      sel.innerHTML = `<option value="">${list.length ? 'Veldu …' : 'Ekkert fannst á vefnum'}</option>` + list.map((n, i) => `<option value="${i}">${esc(n.date ? n.date + ' · ' : '')}${esc(n.title)}</option>`).join('');
      sel.addEventListener('change', () => { const n = list[Number(sel.value)]; if (n && b.items.length < 6) { b.items.push(n); commit(); } });
    }
    sideBody.querySelector('[data-news-latest]')?.addEventListener('click', () => { b.items = list.slice(0, 3); commit(); });
  }

  // Forskoðunartexti og efnislína: skrifaðir í skrefi 1 en geymdir með efninu
  const pre = document.querySelector<HTMLInputElement>('[name=preheader]');
  pre?.addEventListener('input', () => { state.preheader = pre.value; commit({ render: false, typing: true }); });

  if (!input.value || !parseContent(input.value)) { input.value = JSON.stringify(state); last = input.value; }
  render();
  updateUndo();
  // Sækja nýjustu stöðu leikja í úrslita- og viðburðakubbum sem eru þegar í póstinum
  if (!disabled) for (const t of new Set(state.blocks.map((b) => b.type).filter(isFeed))) void loadFeed(t as FeedType);
  // Sniðmátsmyndir
  function tplThumb(key: TemplateKey) {
    const bars: Record<TemplateKey, string> = {
      frettabref: '<i class="h"></i><i class="t w6"></i><i class="l"></i><i class="row"><i class="p"></i><i class="l w7"></i></i><i class="row"><i class="p"></i><i class="l w7"></i></i><i class="b"></i>',
      tilkynning: '<i class="h"></i><i class="t w8"></i><i class="l"></i><i class="l"></i><i class="l w6"></i><i class="b"></i>',
      vidburdur: '<i class="h"></i><i class="img"></i><i class="t w7"></i><i class="l w8"></i><i class="b c"></i>',
      autt: '<i class="h"></i><i class="l"></i><i class="l w8"></i>',
    };
    return `<span class="eb-thumb">${bars[key]}</span>`;
  }
}
