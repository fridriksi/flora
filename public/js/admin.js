// Vefumsjón Flóru: ritill, upphleðsla með sjálfvirkri minnkun mynda, albúm og staðfestingar
(() => {
  // Dagsetningar á íslensku í síma: Safari á iPhone (og fleiri snertivafrar) sýnir dagsetningarreiti á tungumáli
  // símans, ekki síðunnar („15 Dec 2026“). Þar er dagsetningin sýnd á íslensku ofan á reitnum; dagatal símans
  // opnast áfram við snertingu. Í tölvu er reitnum ekki breytt, svo hægt sé að slá inn dagsetningu.
  if (matchMedia('(pointer: coarse)').matches) {
    const MON = ['jan.', 'feb.', 'mars', 'apr.', 'maí', 'júní', 'júlí', 'ágú.', 'sep.', 'okt.', 'nóv.', 'des.'];
    const fmt = (inp) => {
      const m = /^(\d{4})-(\d\d)(?:-(\d\d))?(?:T(\d\d:\d\d))?/.exec(inp.value);
      if (!m) return '';
      const d = m[3] ? `${Number(m[3])}. ` : '';
      return `${d}${MON[Number(m[2]) - 1]} ${m[1]}${m[4] ? ` kl. ${m[4]}` : ''}`;
    };
    const setup = (inp) => {
      if (inp.dataset.isDate) return;
      inp.dataset.isDate = '1';
      const wrap = document.createElement('span');
      wrap.className = 'date-is';
      inp.parentNode.insertBefore(wrap, inp);
      wrap.appendChild(inp);
      const label = document.createElement('span');
      label.className = 'date-is-label';
      label.setAttribute('aria-hidden', 'true');
      wrap.appendChild(label);
      const show = () => { label.textContent = fmt(inp); wrap.classList.toggle('has-value', !!label.textContent); };
      inp.addEventListener('input', show);
      inp.addEventListener('change', show);
      show();
    };
    const SEL = 'input[type="date"], input[type="datetime-local"], input[type="month"]';
    const scan = (root) => root.querySelectorAll?.(SEL).forEach(setup);
    scan(document);
    new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => { if (n.nodeType === 1) { if (n.matches(SEL)) setup(n); else scan(n); } })))
      .observe(document.body, { childList: true, subtree: true });
    // Gildi sem forskrift setur (t.d. sjálfvirk útfylling úrslita) kallar ekki alltaf á input-atburð
    document.addEventListener('focusout', (e) => { if (e.target.matches?.(SEL)) e.target.dispatchEvent(new Event('change')); });
  }

  // Staðfesting inni á síðunni í stað glugga vafrans (confirm)
  let confirmDlg = null;
  const VERBS = ['Eyða', 'Senda', 'Tímasetja', 'Færa', 'Sameina', 'Fjarlægja', 'Hafna', 'Skipta', 'Afturkalla', 'Loka', 'Birta', 'Samþykkja', 'Hætta', 'Endurheimta', 'Tæma', 'Raða'];
  const askConfirm = (msg, opts = {}) => new Promise((resolve) => {
    if (!confirmDlg) {
      confirmDlg = document.createElement('dialog');
      confirmDlg.className = 'confirm-dlg';
      confirmDlg.setAttribute('aria-labelledby', 'cd-title');
      confirmDlg.innerHTML = '<h2 id="cd-title"></h2><p class="cd-msg"></p><div class="form-actions"><button type="button" class="btn" data-cd-ok></button><button type="button" class="btn ghost" data-cd-cancel>Hætta við</button></div>';
      document.body.appendChild(confirmDlg);
      confirmDlg.querySelector('[data-cd-cancel]').addEventListener('click', () => confirmDlg.close(''));
      confirmDlg.querySelector('[data-cd-ok]').addEventListener('click', () => confirmDlg.close('ok'));
      confirmDlg.addEventListener('click', (e) => { if (e.target === confirmDlg) confirmDlg.close(''); });
    }
    const first = String(msg).split(/[\s?]/)[0];
    const verb = opts.ok || (VERBS.includes(first) ? first : 'Já, halda áfram');
    const danger = opts.danger ?? /^(Eyða|Fjarlægja|Hafna|Tæma)/.test(String(msg));
    confirmDlg.querySelector('h2').textContent = opts.title || (danger ? 'Ertu viss?' : 'Staðfesta');
    confirmDlg.querySelector('.cd-msg').textContent = msg;
    const ok = confirmDlg.querySelector('[data-cd-ok]');
    ok.textContent = verb;
    ok.classList.toggle('danger', danger);
    confirmDlg.returnValue = '';
    confirmDlg.onclose = () => resolve(confirmDlg.returnValue === 'ok');
    confirmDlg.showModal();
    (danger ? confirmDlg.querySelector('[data-cd-cancel]') : ok).focus();
  });
  window.askConfirm = askConfirm;
  // Myndir fyrir kubbaritil Samskipta: upphleðsla og val úr myndasafni (upload og pickMedia eru skilgreind neðar)
  window.hamarMedia = { upload: (f) => upload(f), pick: (kind, done) => pickMedia(kind, done) };


  // Hjálp og leiðbeiningar (/stjorn/hjalp): leit í leiðbeiningum opnar það sem passar; #slóð opnar eina grein; ?q= fyllir leitina
  const helpInput = document.querySelector('[data-help-search]');
  if (helpInput) {
    const items = [...document.querySelectorAll('.help-item')];
    const groups = [...document.querySelectorAll('.help-group')];
    const empty = document.querySelector('[data-help-empty]');
    const quick = document.querySelector('.help-quick');
    // Sama regla og fold() í src/routes/hjalp.tsx: lágstafir, án kommna, ð/þ/æ/ö umrituð
    const norm = (s) => s.toLowerCase().replace(/ð/g, 'd').replace(/þ/g, 'th').replace(/æ/g, 'ae').replace(/ö/g, 'o').normalize('NFD').replace(/[̀-ͯ]/g, '');
    items.forEach((d) => { d.dataset.text = norm(d.textContent + ' ' + (d.dataset.keywords || '')); });
    const run = () => {
      const words = norm(helpInput.value).split(/\s+/).filter((w) => w.length > 1);
      let shown = 0;
      items.forEach((d) => {
        const hit = words.every((w) => d.dataset.text.includes(w));
        d.hidden = !hit;
        if (hit) shown++;
        if (words.length) d.open = hit && shown <= 3;
      });
      groups.forEach((g) => { g.hidden = !g.querySelector('.help-item:not([hidden])'); });
      if (quick) quick.hidden = words.length > 0;
      if (empty) empty.hidden = shown > 0;
    };
    helpInput.addEventListener('input', run);
    const q = new URLSearchParams(location.search).get('q');
    if (q) { helpInput.value = q; run(); }
    const openHash = () => {
      const d = location.hash && document.getElementById(decodeURIComponent(location.hash.slice(1)));
      if (d && d.classList.contains('help-item')) {
        if (d.hidden) { helpInput.value = ''; run(); }
        d.open = true;
        d.scrollIntoView({ block: 'start' });
      }
    };
    window.addEventListener('hashchange', openHash);
    openHash();
  }
  // Ctrl K / Cmd K: leit efst á síðunni
  const topQ = document.querySelector('[data-top-search]');
  if (topQ) document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); topQ.focus(); topQ.select(); }
  });
  // Notandavalmynd lokast þegar smellt er utan hennar
  document.addEventListener('click', (e) => { document.querySelectorAll('details.user-menu[open]').forEach((d) => { if (!d.contains(e.target)) d.open = false; }); });
  // Í submit-atburði: stöðva sendingu, spyrja og senda formið svo áfram ef svarað er játandi
  const confirmSubmit = (e, msg, opts) => {
    const form = e.target;
    if (form.__confirmed || e.defaultPrevented) return;
    e.preventDefault();
    const sub = e.submitter && e.submitter.form === form ? e.submitter : undefined;
    askConfirm(msg, opts).then((yes) => {
      if (!yes) return;
      form.__confirmed = true;
      try { form.requestSubmit(sub); } finally { form.__confirmed = false; }
    });
  };

  // Sömu skilaboð birtast aðeins einu sinni (almenn skilaboð síðunnar og skilaboð einstakra síðna)
  const seenFlash = new Set();
  document.querySelectorAll('.flash').forEach((f) => {
    const t = f.textContent.trim();
    if (!t) return;
    if (seenFlash.has(t)) f.remove(); else seenFlash.add(t);
  });

  // Valmynd sem táknastika á mjórri skjám: örin efst opnar hana yfir síðuna
  const side = document.querySelector('.side');
  const scrim = document.querySelector('.side-scrim');
  const sideBtn = document.querySelector('.side-toggle');
  if (side && sideBtn) {
    const setOpen = (on) => {
      side.classList.toggle('open', on);
      if (scrim) scrim.hidden = !on;
      sideBtn.setAttribute('aria-expanded', String(on));
      sideBtn.setAttribute('aria-label', on ? 'Loka valmynd' : 'Opna valmynd');
      sideBtn.title = on ? 'Loka valmynd' : 'Opna valmynd';
    };
    document.querySelectorAll('[data-side-toggle]').forEach((el) => el.addEventListener('click', () => setOpen(!side.classList.contains('open'))));
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && side.classList.contains('open')) setOpen(false); });
  }

  // Töflur í símum: hver lína verður spjald og hver reitur fær heiti dálksins (úr thead)
  document.querySelectorAll('table.tbl').forEach((tbl) => {
    if (tbl.querySelector('tbody input:not([type=hidden]), tbody select, tbody textarea')) return;
    const heads = [...tbl.querySelectorAll('thead th')].map((th) => th.textContent.trim());
    if (!heads.length) return;
    tbl.classList.add('cards');
    tbl.querySelectorAll('tbody tr').forEach((tr) => {
      [...tr.children].forEach((td, i) => { if (heads[i] && !td.classList.contains('drag-col')) td.dataset.label = heads[i]; });
    });
  });

  const MAX_SIDE = 2000;   // lengsta hlið myndar eftir minnkun
  const QUALITY = 0.85;

  /** Minnkar stórar myndir í vafranum áður en þær eru sendar */
  async function shrink(file) {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 400 * 1024) return file;
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
      const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
      if (scale === 1 && file.size < 2.5 * 1024 * 1024) return file;
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(bmp.width * scale);
      canvas.height = Math.round(bmp.height * scale);
      canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
      const type = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
      const blob = await new Promise((r) => canvas.toBlob(r, type, QUALITY));
      if (!blob || blob.size >= file.size) return file;
      const name = file.name.replace(/\.[^.]+$/, '') + (type === 'image/png' ? '.png' : '.jpg');
      return new File([blob], name, { type });
    } catch {
      return file;
    }
  }

  async function upload(file) {
    const mb = (n) => (n / 1024 / 1024).toLocaleString('is-IS', { maximumFractionDigits: 1 });
    if (file.size > 25 * 1024 * 1024) throw new Error(`Skráin „${file.name}“ er ${mb(file.size)} MB en hámarkið er 25 MB.`);
    const fd = new FormData();
    fd.append('file', await shrink(file));
    // Hættir eftir 2 mínútur svo reiturinn festist ekki ef tengingin slitnar
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 120000);
    let res;
    try {
      res = await fetch('/stjorn/upload', { method: 'POST', body: fd, credentials: 'same-origin', signal: ctl.signal });
    } catch (e) {
      throw new Error(e.name === 'AbortError' ? 'Upphleðslan tók of langan tíma. Reyndu aftur.' : 'Ekki náðist samband við vefinn. Athugaðu nettenginguna og reyndu aftur.');
    } finally { clearTimeout(timer); }
    const json = await res.json().catch(() => ({}));
    if (res.status === 401 || res.redirected) throw new Error('Þú ert ekki lengur skráð/ur inn. Endurhlaðið síðunni og skráðu þig inn aftur.');
    if (!res.ok || !json.location) throw new Error(json.error || `Upphleðsla mistókst (villa ${res.status}).`);
    return json.location;
  }

  // Ritill (TinyMCE 6)
  if (window.tinymce && document.querySelector('textarea.rte')) {
    const base = {
      menubar: false,
      branding: false,
      promotion: false,
      license_key: 'gpl',
      language: 'is_IS',
      language_url: document.querySelector('script[data-tinymce-is]')?.dataset.tinymceIs || '/js/tinymce-is.js',
      content_style: 'ul.link-list{list-style:none;padding:0;border-top:1px solid #e3e8f2} ul.link-list li{border-bottom:1px solid #e3e8f2;padding:8px 0;font-weight:600} body{font-family:"Source Sans 3",system-ui,sans-serif;font-size:17px;line-height:1.6;color:#16203f;margin:16px} table{border-collapse:collapse} td,th{border:1px solid #e3e8f2;padding:6px 8px} img{max-width:100%;height:auto}',
      convert_urls: false,
      entity_encoding: 'raw',
      relative_urls: false,
      paste_data_images: true,
      images_upload_handler: (blobInfo) => upload(new File([blobInfo.blob()], blobInfo.filename(), { type: blobInfo.blob().type })),
      file_picker_types: 'file image',
      file_picker_callback: (cb, _value, meta) => {
        pickMedia(meta.filetype === 'image' ? 'image' : 'file', (url, name) => cb(url, { text: name, alt: '' }));
      },
      link_default_target: '',
      table_default_attributes: {},
      table_default_styles: { width: '100%' },
      block_formats: 'Málsgrein=p; Fyrirsögn=h2; Undirfyrirsögn=h3; Smáfyrirsögn=h4',
      // Listi af tenglum birtist sem snyrtilegur tenglalisti á vefnum (eins og á Lög og reglugerðir)
      style_formats: [{ title: 'Tenglalisti', selector: 'ul', classes: 'link-list' }],
      style_formats_autohide: true,
    };
    // MyTicket.is (ef viðbótin er virk): miðasala, verslun, styrkir og árskort sett inn í texta sem vefhlutar
    const mt = document.querySelector('script[data-myticket]');
    const MT = { 'myticket-events': 'Miðasala: leikir og viðburðir í sölu', 'myticket-shop': 'Vefverslun', 'myticket-support': 'Styrktaraðild', 'myticket-passes': 'Árskort og klippikort', 'myticket-buy': 'Kaupa miða' };
    const mtStyle = Object.entries(MT).map(([t, l]) => `${t}::before{content:"MyTicket · ${l}" attr(event) attr(game)}`).join(' ')
      + ' myticket-events,myticket-shop,myticket-support,myticket-passes{display:block;margin:12px 0;padding:16px;border:2px dashed #3672d3;border-radius:8px;background:#f3f6fd;color:#1d4a9a;font-weight:600;font-size:15px}'
      + ' myticket-buy{display:inline-block;padding:6px 12px;border:2px dashed #3672d3;border-radius:6px;background:#f3f6fd;color:#1d4a9a;font-weight:600;font-size:15px}';
    const mtSetup = (ed) => {
      const put = (html) => ed.insertContent(html + '<p></p>');
      const buy = () => ed.windowManager.open({
        title: 'Kaupa miða á einn viðburð',
        body: { type: 'panel', items: [
          { type: 'input', name: 'ev', label: 'Slóð viðburðarins á MyTicket (t.d. myticket.is/hamar/e/ev_…)' },
          { type: 'input', name: 'label', label: 'Texti á hnappi' },
        ] },
        initialData: { ev: '', label: 'Kaupa miða' },
        buttons: [{ type: 'cancel', text: 'Hætta við' }, { type: 'submit', text: 'Setja inn', primary: true }],
        onSubmit: (api) => {
          const d = api.getData(), id = (String(d.ev).match(/ev_[a-z0-9]+/) || [])[0];
          if (!id) { ed.windowManager.alert('Slóðin þarf að vera á viðburð á MyTicket (inniheldur ev_…).'); return; }
          const label = String(d.label || '').replace(/[<>"&]/g, '').trim();
          ed.insertContent(`<myticket-buy event="${id}"${label && label !== 'Kaupa miða' ? ` label="${label}"` : ''}></myticket-buy>&nbsp;`);
          api.close();
        },
      });
      ed.ui.registry.addMenuButton('myticket', {
        text: 'MyTicket',
        tooltip: 'Setja inn miðasölu, vefverslun, styrki eða árskort frá MyTicket',
        fetch: (cb) => cb([
          { type: 'menuitem', text: MT['myticket-events'], onAction: () => put('<myticket-events limit="6"></myticket-events>') },
          { type: 'menuitem', text: 'Kaupahnappur fyrir einn viðburð…', onAction: buy },
          { type: 'menuitem', text: MT['myticket-shop'], onAction: () => put('<myticket-shop limit="8"></myticket-shop>') },
          { type: 'menuitem', text: MT['myticket-support'], onAction: () => put('<myticket-support></myticket-support>') },
          { type: 'menuitem', text: MT['myticket-passes'], onAction: () => put('<myticket-passes></myticket-passes>') },
        ]),
      });
    };
    tinymce.init({
      ...base,
      selector: 'textarea.rte:not(.rte-small)',
      height: 520,
      plugins: 'lists link image table autolink media code wordcount',
      toolbar: 'blocks styles | bold italic | bullist numlist | link image media table | blockquote alignleft aligncenter | removeformat code' + (mt ? ' | myticket' : ''),
      // Vefhlutar MyTicket haldast í textanum (tómir; embed.js teiknar þá á vefnum)
      custom_elements: 'myticket-events,myticket-shop,myticket-support,myticket-passes,~myticket-buy',
      extended_valid_elements: 'myticket-events[deild|limit|label|layout|empty|image],myticket-shop[limit|label|empty],myticket-support[limit|label|empty],myticket-passes[limit|label|empty],myticket-buy[event|game|label]',
      content_style: base.content_style + ' ' + mtStyle,
      ...(mt ? { setup: mtSetup } : {}),
    });
    tinymce.init({ ...base, selector: 'textarea.rte-small', height: 160, plugins: 'link autolink', toolbar: 'bold italic link | removeformat' });
  }

  // Velja úr myndasafni: einn gluggi sem allir mynda- og skjalareitir (og ritillinn) nota
  let picker = null;
  function pickMedia(kind, done) {
    if (!picker) {
      picker = document.createElement('dialog');
      picker.className = 'media-picker';
      picker.innerHTML = '<div class="mp-head"><h2>Velja úr myndasafni</h2><button type="button" class="btn small ghost" data-mp-close>Loka</button></div>'
        + '<div class="mp-tools"><input type="search" placeholder="Leita eftir skráarheiti…" aria-label="Leita í myndasafni" />'
        + '<label class="btn small">Hlaða upp nýrri<input type="file" hidden /></label></div>'
        + '<div class="mp-grid" aria-live="polite"></div><p class="mp-status muted small"></p>'
        + '<div class="mp-foot"><button type="button" class="btn small ghost" data-mp-more hidden>Sýna fleiri</button></div>';
      document.body.appendChild(picker);
      picker.querySelector('[data-mp-close]').addEventListener('click', () => picker.close());
      picker.addEventListener('click', (e) => { if (e.target === picker) picker.close(); });
    }
    const grid = picker.querySelector('.mp-grid');
    const status = picker.querySelector('.mp-status');
    const more = picker.querySelector('[data-mp-more]');
    const search = picker.querySelector('input[type=search]');
    const file = picker.querySelector('input[type=file]');
    file.accept = kind === 'image' ? 'image/*' : '.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,image/*';
    let pageNo = 1; let timer = 0; let seq = 0;
    const choose = (url, name) => { picker.close(); done(url, name); };
    async function load(reset) {
      if (reset) { pageNo = 1; grid.innerHTML = ''; }
      const my = ++seq;
      status.textContent = 'Sæki…';
      const qs = new URLSearchParams({ q: search.value.trim(), s: String(pageNo) });
      if (kind === 'image') qs.set('tegund', 'myndir');
      try {
        const res = await fetch('/stjorn/skrar/json?' + qs, { credentials: 'same-origin' });
        const data = await res.json();
        if (my !== seq) return;
        for (const it of data.items) {
          const b = document.createElement('button');
          b.type = 'button'; b.className = 'mp-item'; b.title = it.name;
          if (it.image) { const img = document.createElement('img'); img.src = it.url; img.alt = ''; img.loading = 'lazy'; b.appendChild(img); }
          else { const ext = document.createElement('span'); ext.className = 'mp-ext'; ext.textContent = (it.name.split('.').pop() || '').toUpperCase(); b.appendChild(ext); }
          const cap = document.createElement('span'); cap.className = 'mp-name'; cap.textContent = it.name; b.appendChild(cap);
          b.addEventListener('click', () => choose(it.url, it.name));
          grid.appendChild(b);
        }
        more.hidden = !data.more;
        status.textContent = grid.children.length ? '' : 'Ekkert fannst.';
      } catch { status.textContent = 'Ekki tókst að sækja myndasafnið.'; }
    }
    search.oninput = () => { clearTimeout(timer); timer = setTimeout(() => load(true), 250); };
    search.onkeydown = (e) => { if (e.key === 'Enter') e.preventDefault(); };
    more.onclick = () => { pageNo++; load(false); };
    file.onchange = async () => {
      const f = file.files[0]; if (!f) return;
      status.textContent = 'Hleð upp…';
      try { const url = await upload(f); file.value = ''; choose(url, f.name); } catch (e) { status.textContent = e.message; file.value = ''; }
    };
    search.value = '';
    picker.showModal();
    search.focus();
    load(true);
  }

  // Færa myndir milli albúma: telja valdar myndir og staðfesta
  const moveBar = document.querySelector('[data-move-bar]');
  if (moveBar) {
    const form = moveBar.closest('form');
    const sel = moveBar.querySelector('#move_to');
    const btn = moveBar.querySelector('[data-move-btn]');
    const count = moveBar.querySelector('[data-move-count]');
    const picked = () => form.querySelectorAll('[data-move-pick]:checked').length;
    const sync = () => {
      const n = picked();
      count.textContent = n ? `${n} ${n === 1 ? 'mynd valin' : 'myndir valdar'}` : 'Engin mynd valin';
      btn.disabled = !n || !sel.value;
    };
    form.addEventListener('change', sync);
    form.addEventListener('submit', (e) => {
      if (e.submitter !== btn) return;
      const n = picked();
      const name = sel.options[sel.selectedIndex]?.textContent ?? '';
      confirmSubmit(e, `Færa ${n} ${n === 1 ? 'mynd' : 'myndir'} í „${name}“?`);
    });
    sync();
  }

  // Draga myndir: innan albúmsins breytir röðinni, á albúmsreit færir myndina (og aðrar hakaðar) í það albúm
  const photoGrid = document.querySelector('.photo-grid');
  if (photoGrid && moveBar) {
    const form = photoGrid.closest('form');
    const sel = form.querySelector('#move_to');
    const btn = form.querySelector('[data-move-btn]');
    const hint = form.querySelector('[data-reorder-hint]');
    let dragged = null;
    const renumber = () => {
      photoGrid.querySelectorAll('figure').forEach((fig, i) => { const inp = fig.querySelector('input[name^=sort_]'); if (inp) inp.value = String(i + 1); });
      if (hint) hint.hidden = false;
    };
    photoGrid.querySelectorAll('figure[data-pid]').forEach((fig) => {
      fig.addEventListener('dragstart', (e) => {
        if (e.target.closest('input, textarea, label')) { e.preventDefault(); return; }
        dragged = fig; fig.classList.add('dragging'); moveBar.classList.add('drag-on');
        e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', fig.dataset.pid);
      });
      fig.addEventListener('dragend', () => { fig.classList.remove('dragging'); moveBar.classList.remove('drag-on'); dragged = null; });
      fig.addEventListener('dragover', (e) => {
        if (!dragged || dragged === fig) return;
        e.preventDefault();
        const r = fig.getBoundingClientRect();
        const after = (e.clientX - r.left) > r.width / 2;
        fig.parentNode.insertBefore(dragged, after ? fig.nextSibling : fig);
      });
      fig.addEventListener('drop', (e) => { if (dragged) { e.preventDefault(); renumber(); } });
    });
    form.querySelectorAll('[data-drop-album]').forEach((li) => {
      li.addEventListener('dragover', (e) => { if (dragged) { e.preventDefault(); li.classList.add('over'); } });
      li.addEventListener('dragleave', () => li.classList.remove('over'));
      li.addEventListener('drop', (e) => {
        e.preventDefault(); li.classList.remove('over');
        if (!dragged) return;
        const box = dragged.querySelector('[data-move-pick]');
        // Dregin mynd sem er hökuð tekur allar hakaðar með sér; annars fer aðeins hún
        if (!box.checked) form.querySelectorAll('[data-move-pick]').forEach((b) => { b.checked = false; });
        box.checked = true;
        const n = form.querySelectorAll('[data-move-pick]:checked').length;
        const name = li.querySelector('strong').textContent;
        askConfirm(`Færa ${n} ${n === 1 ? 'mynd' : 'myndir'} í „${name}“?`).then((yes) => {
          if (!yes) return;
          sel.value = li.dataset.dropAlbum;
          btn.disabled = false;
          form.__confirmed = true;
          try { form.requestSubmit(btn); } finally { form.__confirmed = false; }
        });
      });
    });
  }

  // Mynda- og skjalareitir
  document.querySelectorAll('.upload-field').forEach((box) => {
    const pick = document.createElement('button');
    pick.type = 'button'; pick.className = 'btn small ghost'; pick.dataset.pick = '';
    pick.textContent = box.dataset.kind === 'file' ? 'Velja úr safni' : 'Velja úr myndasafni';
    box.querySelector('.upload-row label.btn')?.before(pick);
    pick.addEventListener('click', () => pickMedia(box.dataset.kind === 'file' ? 'file' : 'image', (url) => {
      const t = box.querySelector('input[type=text]'); t.value = url; t.dispatchEvent(new Event('input', { bubbles: true }));
    }));
    const text = box.querySelector('input[type=text]');
    const file = box.querySelector('input[type=file]');
    const preview = box.querySelector('img.preview');
    const sync = () => { if (preview) { preview.src = text.value; preview.hidden = !text.value; } };
    // Of lítil mynd verður óskýr þegar hún er teygð yfir breiðan borða (t.d. forsíðuborðinn)
    const minW = Number(box.dataset.minWidth || 0), warn = box.querySelector('.size-warn');
    if (preview && minW && warn) {
      const check = () => {
        const w = preview.naturalWidth;
        warn.hidden = !(text.value && w && w < minW);
        if (!warn.hidden) warn.textContent = `Myndin er aðeins ${w} px á breidd og verður óskýr á borðanum. Notaðu mynd sem er minnst ${minW} px á breidd, helst 2400 px.`;
      };
      preview.addEventListener('load', check);
      text.addEventListener('input', () => { if (!text.value) warn.hidden = true; });
      if (preview.complete) check();
    }
    text.addEventListener('input', sync);
    box.querySelector('[data-clear]').addEventListener('click', () => { text.value = ''; sync(); });
    // Staða upphleðslu birtist við reitinn (ekki í sprettiglugga sem vafrinn getur lokað á)
    let status = box.querySelector('.upload-status');
    if (!status) { status = document.createElement('p'); status.className = 'upload-status'; status.hidden = true; status.setAttribute('role', 'status'); box.append(status); }
    const say = (msg, kind) => { status.textContent = msg; status.hidden = !msg; status.className = 'upload-status' + (kind ? ' ' + kind : ''); };
    file.addEventListener('change', async () => {
      const f = file.files[0];
      if (!f) return;
      box.classList.add('busy');
      say(`Hleð upp „${f.name}“…`);
      try {
        text.value = await upload(f); sync();
        say(`„${f.name}“ hefur verið hlaðið upp. Mundu að vista.`, 'ok');
      } catch (e) { say(e.message, 'err'); }
      finally { box.classList.remove('busy'); file.value = ''; }
    });
  });


  // Fjölupphleðsla: myndasafn og albúm
  document.querySelectorAll('.upload-drop:not([data-doc-upload])').forEach((drop) => {
    const input = drop.querySelector('input[type=file]');
    const bar = drop.querySelector('progress');
    const albumId = drop.dataset.album;
    async function handle(files) {
      files = [...files];
      if (!files.length) return;
      bar.hidden = false; bar.max = files.length; bar.value = 0;
      const errors = [];
      for (const f of files) {
        try {
          const src = await upload(f);
          if (albumId) {
            const r = await fetch(`/stjorn/myndasofn/${albumId}/baeta`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ src }) });
            if (!r.ok) throw new Error('Ekki tókst að bæta mynd í albúm');
          }
        } catch (e) { errors.push(`${f.name}: ${e.message}`); }
        bar.value += 1;
      }
      if (errors.length) alert('Sumar skrár fóru ekki upp:\n' + errors.join('\n'));
      location.reload();
    }
    input.addEventListener('change', () => handle(input.files));
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); handle(e.dataTransfer.files); });
  });

  // Úrslit: þegar mót er valið úr „Mót og viðburðir“ fyllast heiti, dagsetning og grein út.
  // Reitum sem notandinn hefur sjálfur breytt er ekki skrifað yfir.
  const resEvent = document.getElementById('f_event_id');
  if (resEvent && location.pathname.startsWith('/stjorn/urslit')) {
    const targets = { title: 'f_title', date: 'f_date', sport: 'f_sport', score: 'f_score' };
    const auto = {};
    for (const [k, id] of Object.entries(targets)) { const el = document.getElementById(id); if (el) auto[k] = el.value; }
    resEvent.addEventListener('change', () => {
      const o = resEvent.selectedOptions[0];
      if (!o || !o.dataset.title) return;
      for (const [k, id] of Object.entries(targets)) {
        const el = document.getElementById(id);
        const val = o.dataset[k] || '';
        if (!el || !val || (el.value && el.value !== auto[k])) continue;
        if (el.tagName === 'SELECT' && ![...el.options].some((x) => x.value === val)) continue;
        el.value = val;
        auto[k] = val;
        el.dispatchEvent(new Event('change', { bubbles: true }));
        el.closest('.field')?.classList.add('ai-filled');
      }
    });
  }

  // „Hætta við“: aftur á fyrri lista. Ef komið var af listanum er farið til baka svo síur og blaðsíða haldist.
  document.querySelectorAll('a[data-back]').forEach((a) => {
    a.addEventListener('click', (e) => {
      let ref = null;
      try { ref = document.referrer ? new URL(document.referrer) : null; } catch { ref = null; }
      if (ref && ref.origin === location.origin && ref.pathname === a.getAttribute('href') && history.length > 1) {
        e.preventDefault();
        history.back();
      }
    });
  });

  // Samskipti: ritill fyrir útsendingu (sjálfvirk vistun, flipar, viðtakendur, staðfesting)
  const camp = document.querySelector('form.camp-editor');
  if (camp) {
    const id = camp.dataset.campaign;
    const savedEl = camp.querySelector('[data-saved]');
    const countEl = camp.querySelector('[data-aud-count]');
    const sendBtn = camp.querySelector('[data-send]');
    const fmt = (n) => Number(n).toLocaleString('de-DE');
    let timer = null;
    let saving = Promise.resolve();
    const save = () => {
      if (camp.querySelector('[name=subject]')?.disabled) return saving;
      window.tinymce?.triggerSave?.();
      saving = fetch(`/stjorn/samskipti/${id}/vista`, { method: 'POST', body: new FormData(camp), credentials: 'same-origin' })
        .then((r) => r.ok ? r.json() : null)
        .then((d) => {
          if (!d) return;
          savedEl.textContent = `Vistað kl. ${d.saved}`;
          countEl.textContent = d.empty ? 'Enginn hópur valinn' : `${fmt(d.total)} í hópi · ${fmt(d.sendable)} hægt að senda á`;
          // Hnappurinn í síðasta skrefi: texti fyrir „senda núna“ og „tímasetja“ (sjá email-builder.js)
          if (sendBtn && !sendBtn.textContent.startsWith('Senda til')) {
            sendBtn.dataset.count = String(d.sendable);
            sendBtn.dataset.nowLabel = `Senda núna á ${fmt(d.sendable)} viðtakendur`;
            sendBtn.dataset.laterLabel = `Tímasetja sendingu á ${fmt(d.sendable)} viðtakendur`;
            const later = camp.querySelector('[name=when][value=later]')?.checked;
            sendBtn.textContent = later ? sendBtn.dataset.laterLabel : sendBtn.dataset.nowLabel;
            if (!later) sendBtn.dataset.confirmClick = `Senda núna á ${d.sendable} viðtakendur?`;
          }
        }).catch(() => {});
      return saving;
    };
    const schedule = () => { clearTimeout(timer); savedEl.textContent = 'Óvistaðar breytingar…'; timer = setTimeout(save, 1200); };
    camp.addEventListener('input', (e) => { if (!e.target.closest('.aud-search')) schedule(); });
    camp.addEventListener('change', (e) => { if (!e.target.closest('.aud-search') && e.target.name !== 'source') schedule(); });
    window.tinymce?.on?.('AddEditor', ({ editor }) => editor.on('input change', schedule));
    // Kubbaritillinn (email-builder.js) vistar fyrir skrefaskipti og notar myndasafn og staðfestingu vefumsjónar
    window.hamarCampSave = save;

    // Skrifa / Forskoða
    camp.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', async () => {
      camp.querySelectorAll('[data-tab]').forEach((x) => x.classList.toggle('on', x === b));
      camp.querySelectorAll('[data-pane]').forEach((p) => { p.hidden = p.dataset.pane !== b.dataset.tab; });
      if (b.dataset.tab === 'forskoda') {
        await save();
        const frame = camp.querySelector('.camp-preview');
        frame.src = frame.dataset.src + '?t=' + Date.now();
      }
    }));

    // Leit í félögum og Allir / Fjarlægja
    const search = camp.querySelector('.aud-search');
    const items = [...camp.querySelectorAll('.aud-list .check')];
    search?.addEventListener('input', () => { const q = search.value.trim().toLowerCase(); items.forEach((l) => { l.hidden = !!q && !l.dataset.name.includes(q); }); });
    camp.querySelector('[data-aud-all]')?.addEventListener('click', () => { items.filter((l) => !l.hidden).forEach((l) => { l.querySelector('input').checked = true; }); schedule(); });
    camp.querySelector('[data-aud-none]')?.addEventListener('click', () => { items.forEach((l) => { l.querySelector('input').checked = false; }); schedule(); });

    // Staðfesting á hnöppum (sending, eyðing, sækja efni). Vistar fyrst svo ekkert glatist.
    camp.addEventListener('submit', (e) => {
      const b = e.submitter;
      window.tinymce?.triggerSave?.();
      if (b?.dataset.confirmClick) confirmSubmit(e, b.dataset.confirmClick, b.dataset.confirmOk ? { ok: b.dataset.confirmOk } : undefined);
    });
    // Enter í reit á ekki að senda formið (sjálfvirk vistun sér um það)
    camp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); save(); } });
    camp.querySelector('[data-aud-csv]')?.addEventListener('click', async (e) => { e.preventDefault(); await save(); location.href = e.currentTarget.href; });
  }

  // Hnappar með data-confirm-btn biðja um staðfestingu áður en formið er sent (t.d. hafna umsókn)
  document.addEventListener('submit', (e) => {
    const msg = e.submitter?.dataset?.confirmBtn;
    if (msg) confirmSubmit(e, msg);
  });

  // Umsóknarform Verkefnasjóðs: bæta við, færa og eyða reitum
  const ffList = document.querySelector('[data-ff-list]');
  if (ffList) {
    const tpl = document.querySelector('[data-ff-template]');
    const wire = (row) => {
      const type = row.querySelector('[data-ff-type]');
      const opts = row.querySelector('[data-ff-options]');
      type?.addEventListener('change', () => { opts.hidden = type.value !== 'select'; });
      row.querySelector('[data-ff-up]').addEventListener('click', () => { if (row.previousElementSibling) row.parentNode.insertBefore(row, row.previousElementSibling); });
      row.querySelector('[data-ff-down]').addEventListener('click', () => { if (row.nextElementSibling) row.parentNode.insertBefore(row.nextElementSibling, row); });
      row.querySelector('[data-ff-remove]')?.addEventListener('click', () => { askConfirm('Fjarlægja reitinn úr forminu?').then((yes) => { if (yes) row.remove(); }); });
    };
    ffList.querySelectorAll('[data-ff-row]').forEach(wire);
    document.querySelector('[data-ff-add]').addEventListener('click', () => {
      const row = tpl.content.firstElementChild.cloneNode(true);
      ffList.append(row);
      wire(row);
      row.querySelector('input[name=field_label]').focus();
    });
  }

  // Röðun með því að draga línur (t.d. stjórnir og nefndir); örvar fyrir síma og lyklaborð. Vistast strax.
  document.querySelectorAll('tbody[data-sortable]').forEach((body) => {
    const status = document.querySelector('[data-sort-status]');
    let dragged = null;
    const save = async () => {
      const ids = [...body.querySelectorAll('tr[data-id]')].map((tr) => tr.dataset.id);
      if (status) status.textContent = 'Vista röð…';
      try {
        const r = await fetch(body.dataset.sortable, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids }) });
        if (!r.ok) throw new Error();
        if (status) status.textContent = 'Röð vistuð.';
      } catch { if (status) status.textContent = 'Ekki tókst að vista röðina. Endurhlaðið síðuna og reynið aftur.'; }
    };
    body.addEventListener('dragstart', (e) => {
      dragged = e.target.closest('tr[data-id]');
      if (!dragged) return;
      dragged.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', dragged.dataset.id);
    });
    body.addEventListener('dragover', (e) => {
      if (!dragged) return;
      e.preventDefault();
      const over = e.target.closest('tr[data-id]');
      if (!over || over === dragged) return;
      const box = over.getBoundingClientRect();
      over.parentNode.insertBefore(dragged, e.clientY > box.top + box.height / 2 ? over.nextSibling : over);
    });
    body.addEventListener('drop', (e) => e.preventDefault());
    body.addEventListener('dragend', () => {
      if (!dragged) return;
      dragged.classList.remove('dragging');
      dragged = null;
      save();
    });
    body.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-move]');
      if (!btn) return;
      const tr = btn.closest('tr');
      const other = btn.dataset.move === '-1' ? tr.previousElementSibling : tr.nextElementSibling;
      if (!other) return;
      if (btn.dataset.move === '-1') tr.parentNode.insertBefore(tr, other);
      else tr.parentNode.insertBefore(other, tr);
      btn.focus();
      save();
    });
  });

  // Myndir og skjöl: eyða einni skrá eða mörgum völdum, með staðfestingu
  const mediaForm = document.querySelector('form[data-media-delete]');
  if (mediaForm) {
    const bar = mediaForm.querySelector('.media-select-bar');
    const count = mediaForm.querySelector('[data-selected-count]');
    const boxes = () => [...mediaForm.querySelectorAll('input[name=keys]:checked')];
    const update = () => {
      const n = boxes().length;
      bar.hidden = n === 0;
      count.textContent = n === 1 ? '1 valin' : `${n} valdar`;
      mediaForm.querySelectorAll('input[name=keys]').forEach((b) => b.closest('figure').classList.toggle('selected', b.checked));
    };
    mediaForm.addEventListener('change', (e) => { if (e.target.name === 'keys') update(); });
    mediaForm.querySelector('[data-select-none]').addEventListener('click', () => { boxes().forEach((b) => { b.checked = false; }); update(); });
    mediaForm.addEventListener('submit', (e) => {
      const btn = e.submitter;
      const msg = btn && btn.name === 'key'
        ? `Eyða „${btn.dataset.name}“? Það er ekki hægt að afturkalla.`
        : `Eyða ${boxes().length} völdum skrám? Það er ekki hægt að afturkalla.`;
      confirmSubmit(e, msg);
    });
    update();
  }

  // Síðutré: sýna/fela kafla undir yfirsíðu
  document.querySelectorAll('[data-unfold]').forEach((btn) => {
    const label = btn.textContent;
    btn.addEventListener('click', () => {
      const rows = document.querySelectorAll('tr.' + btn.dataset.unfold);
      const open = btn.getAttribute('aria-expanded') !== 'true';
      rows.forEach((r) => { r.hidden = !open; });
      btn.setAttribute('aria-expanded', String(open));
      btn.textContent = open ? 'Fela kafla' : label;
    });
  });


  // Héraðsþing: þinggögn sem röð af skjölum (hlaða upp mörgum, breyta heiti, raða, fjarlægja)
  const docRows = document.querySelector('[data-doc-rows]');
  if (docRows) {
    const tpl = document.getElementById('doc-row-tpl');
    const wire = (row) => {
      row.querySelector('[data-doc-remove]').addEventListener('click', () => row.remove());
      row.querySelector('[data-doc-up]').addEventListener('click', () => { if (row.previousElementSibling) row.parentNode.insertBefore(row, row.previousElementSibling); });
      row.querySelector('[data-doc-down]').addEventListener('click', () => { if (row.nextElementSibling) row.parentNode.insertBefore(row.nextElementSibling, row); });
    };
    docRows.querySelectorAll('.doc-row').forEach(wire);
    const drop = document.querySelector('[data-doc-upload]');
    const input = drop.querySelector('input[type=file]');
    const bar = drop.querySelector('progress');
    const add = async (files) => {
      files = [...files];
      if (!files.length) return;
      bar.hidden = false; bar.max = files.length; bar.value = 0;
      for (const f of files) {
        try {
          const url = await upload(f);
          const row = tpl.content.firstElementChild.cloneNode(true);
          row.querySelector('input[name=doc_title]').value = f.name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ');
          row.querySelector('input[name=doc_file]').value = url;
          const a = row.querySelector('.doc-file'); a.href = url; a.textContent = f.name;
          docRows.appendChild(row); wire(row);
          row.closest('form').dispatchEvent(new Event('input', { bubbles: true }));
        } catch (e) { alert(`${f.name}: ${e.message}`); }
        bar.value += 1;
      }
      bar.hidden = true; input.value = '';
    };
    input.addEventListener('change', () => add(input.files));
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); add(e.dataTransfer.files); });
  }

  // Fellilisti með gátreitum (t.d. íþróttagreinar félags)
  document.querySelectorAll('details[data-multi]').forEach((d) => {
    const label = d.querySelector('[data-multi-label]');
    d.addEventListener('change', () => {
      const picked = [...d.querySelectorAll('input:checked')].map((i) => i.value);
      label.textContent = picked.length ? picked.join(', ') : label.dataset.empty;
    });
    document.addEventListener('click', (e) => { if (d.open && !d.contains(e.target)) d.open = false; });
  });

  // Mót og viðburðir: líma inn texta (boðsbréf, tölvupóst) og fylla reitina út eftir reglum. Allt gerist í vafranum.
  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'maí', 'jún', 'júl', 'ágú', 'sep', 'okt', 'nóv', 'des'];
  const SPORT_WORDS = [
    [/frjáls|langstökk|hástökk|kúluvarp|spjótkast|kringlukast|hlaup/i, 'Frjálsíþróttir'], [/\bsund/i, 'Sund'], [/glím/i, 'Glíma'],
    [/golf/i, 'Golf'], [/knattspyrn|fótbolt/i, 'Knattspyrna'], [/körfu/i, 'Körfuknattleikur'], [/handknatt|handbolt/i, 'Handknattleikur'],
    [/blak/i, 'Blak'], [/borðtenn/i, 'Borðtennis'], [/bogfim/i, 'Bogfimi'], [/fimleik/i, 'Fimleikar'], [/hesta|reiðmennsk|tölt/i, 'Hestaíþróttir'],
    [/júdó/i, 'Júdó'], [/motocross/i, 'Motocross'], [/pílu/i, 'Pílukast'], [/\bskák/i, 'Skák'], [/skotfimi|skotíþrótt/i, 'Skotíþróttir'],
    [/starfsíþrótt/i, 'Starfsíþróttir'], [/taekwondo/i, 'Taekwondo'], [/almenningshlaup|almenningsíþrótt|hreyfivika/i, 'Almenningsíþróttir'],
  ];
  const PLACES = ['Selfoss', 'Hveragerði', 'Þorlákshöfn', 'Hella', 'Hellu', 'Hvolsvöll', 'Laugarvatn', 'Flúðum', 'Flúðir', 'Reykholt', 'Borg',
    'Árnes', 'Stokkseyri', 'Eyrarbakka', 'Laugaland', 'Aratung', 'Þjórsárver', 'Brautarholt', 'Sandvík', 'Kirkjubæjarklaustr', 'Vík', 'Hvoli', 'Vesturbyggð'];
  const pad = (n) => String(n).padStart(2, '0');
  const escHtml = (t) => t.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

  // Allar dagsetningar í línu: „14. mars 2027“, „14.–15. mars“, „14.3.2027“, „14/3“
  function datesIn(line) {
    const out = [];
    const monthRe = /(\d{1,2})\.?\s*(?:[–-]\s*(\d{1,2})\.?\s*)?(jan|feb|mar|apr|maí|mai|jún|jun|júl|jul|ágú|ag|sep|okt|nóv|nov|des)[a-zúíáéóöæþð]*\.?(?:\s+(\d{4}))?/gi;
    let m;
    while ((m = monthRe.exec(line))) {
      const key = m[3].toLowerCase().replace('mai', 'maí').replace('jun', 'jún').replace('jul', 'júl').replace(/^ag$/, 'ágú').replace('nov', 'nóv');
      const mo = MONTHS.indexOf(key.slice(0, 3)) + 1;
      if (mo) out.push({ day: +m[1], end: m[2] ? +m[2] : 0, month: mo, year: m[4] ? +m[4] : 0, at: m.index });
    }
    const numRe = /\b(\d{1,2})[./](\d{1,2})(?:[./](\d{4}))?\b(?!\s*(?:km|m\b|ára|kr))/g;
    while ((m = numRe.exec(line))) {
      if (+m[2] >= 1 && +m[2] <= 12 && +m[1] >= 1 && +m[1] <= 31 && (m[3] || /[./]/.test(m[0]))) {
        if (!m[3] && /kl\.?\s*$/i.test(line.slice(0, m.index))) continue; // „kl. 10.30“ er tími
        out.push({ day: +m[1], end: 0, month: +m[2], year: m[3] ? +m[3] : 0, at: m.index });
      }
    }
    return out.sort((a, b) => a.at - b.at);
  }
  function isoDate(d, today) {
    let y = d.year || today.getFullYear();
    if (!d.year && new Date(y, d.month - 1, d.day) < new Date(today.getFullYear(), today.getMonth(), today.getDate())) y++;
    return `${y}-${pad(d.month)}-${pad(d.day)}`;
  }
  const timeIn = (line) => {
    const m = line.match(/(?:kl\.?|klukkan)\s*(\d{1,2})(?:[.:](\d{2}))?/i) || line.match(/\b(\d{1,2})[:](\d{2})\b/);
    return m && +m[1] < 24 ? `${pad(m[1])}:${m[2] || '00'}` : '';
  };

  function parseEvent(text, clubs) {
    const today = new Date();
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    // Setningar: punktur, spurningar- eða upphrópunarmerki og síðan hástafur (ekki „16. janúar“)
    const sentences = (l) => l.split(/(?<=[.!?])\s+(?=[A-ZÁÐÉÍÓÚÝÞÆÖ])/).map((x) => x.trim()).filter(Boolean);
    const parts = lines.flatMap(sentences);
    const f = {};
    const label = (re) => { for (const l of lines) { const m = l.match(new RegExp('^(?:' + re + ')\\s*[:–-]\\s*(.+)$', 'i')); if (m) return m[1].trim(); } return ''; };

    // Heiti: fyrsta lína ef hún er stutt, annars fyrsta setning
    const first = lines[0] || '';
    let title = first.length <= 90 ? first : sentences(first)[0];
    // Löng setning: heitið er það sem kemur á undan „verður haldið“, „fer fram“ o.þ.h.
    if (title.length > 60) { const cut = title.split(/\s(?:verður|verða|fer fram|fara fram|er haldið|er haldin|hefst|var haldið)\s/i)[0]; if (cut.length >= 8) title = cut; }
    f.title = title.replace(/[.:]$/, '').slice(0, 120);

    // Dagsetningar: skráningarfrestur úr línu sem nefnir skráningu/frest, annars fyrsta dagsetning er upphaf
    let start = null; let deadline = null; let startLine = '';
    for (const l of parts) {
      const ds = datesIn(l);
      if (!ds.length) continue;
      if (/skráning\w*\s*(lýkur|frest)|frest\w*|skrá\w* (fyrir|í síðasta lagi|eigi síðar)|síðasti skráningardagur/i.test(l)) { if (!deadline) deadline = ds[ds.length - 1]; continue; }
      if (!start) { start = ds[0]; startLine = l; if (ds[1] && !start.end) start.endDate = ds[1]; }
    }
    if (start) {
      const t = timeIn(startLine) || timeIn(label('tími|klukkan|hefst|keppni hefst'));
      f.starts_at = `${isoDate(start, today)}T${t || '00:00'}`;
      const endD = start.end ? { ...start, day: start.end } : start.endDate;
      if (endD) {
        const ts = startLine.match(/(\d{1,2})(?:[.:](\d{2}))?\s*[–-]\s*(\d{1,2})(?:[.:](\d{2}))?/);
        f.ends_at = `${isoDate({ ...endD, year: endD.year || start.year }, today)}T${ts && +ts[3] < 24 && !start.end ? pad(ts[3]) + ':' + (ts[4] || '00') : '00:00'}`;
      } else {
        const range = startLine.match(/(?:kl\.?|klukkan)\s*\d{1,2}(?:[.:]\d{2})?\s*[–-]\s*(\d{1,2})(?:[.:](\d{2}))?/i);
        if (range && +range[1] < 24) f.ends_at = `${isoDate(start, today)}T${pad(range[1])}:${range[2] || '00'}`;
      }
    }
    if (deadline) f.reg_deadline = isoDate(deadline, today);

    // Tengill: helst sá sem tengist skráningu
    const urls = text.match(/https?:\/\/[^\s<>()"]+[^\s<>()".,;:!?]/gi) || [];
    const www = text.match(/\bwww\.[^\s<>()"]+[^\s<>()".,;:!?]/gi) || [];
    const all = [...urls, ...www.map((u) => 'https://' + u)];
    f.url = all.find((u) => /skra|skraning|sportabler|netskraning|abler|forms|mot/i.test(u)) || all[0] || '';

    // Tegund og íþróttagrein
    f.kind = /námskeið|fundur|fundi|þing\b|ársþing|héraðsþing|ráðstefn|hátíð|fyrirlest|vinnustof|æfingabúð/i.test(f.title)
      ? 'vidburdur' : /mót|keppni|leikar|meistara|bikar|hlaup|deild/i.test(text) ? 'mot' : 'vidburdur';
    const sport = SPORT_WORDS.find(([re]) => re.test(f.title)) || SPORT_WORDS.find(([re]) => re.test(text));
    f.sport = sport ? sport[1] : '';

    // Staður: merktur reitur, annars „í/á <Staður>“ eða þekkt staðarheiti
    f.location = label('staður|staðsetning|keppnisstaður|vettvangur');
    if (!f.location) {
      const m = text.match(/(?:haldi[nð]\w*|fer fram|verður)\s[^.\n]*?\s(?:í|á)\s+((?:[A-ZÁÐÉÍÓÚÝÞÆÖ][\wáðéíóúýþæö-]*)(?:\s+(?:[A-ZÁÐÉÍÓÚÝÞÆÖ][\wáðéíóúýþæö-]*|á|í|við))*)/);
      if (m) f.location = m[1].replace(/\s+(á|í|við)$/, '');
      else { const p = PLACES.find((pl) => new RegExp('\\b' + pl, 'i').test(text)); if (p) f.location = text.match(new RegExp('\\b' + p + '\\w*', 'i'))[0]; }
    }

    // Aldursflokkar
    f.age_groups = label('aldur|aldursflokk\\w*|keppnisflokk\\w*|flokkar');
    if (!f.age_groups) {
      const ages = [...text.matchAll(/\b\d{1,2}\s*(?:[–-]\s*\d{1,2}\s*)?ára(?:\s+og\s+(?:eldri|yngri))?|\bU-?\d{2}\b|fullorðn\w*|öldung\w*|\d{1,2}\.\s*flokk\w*/gi)].map((m) => m[0].replace(/\s+/g, ' '));
      f.age_groups = [...new Set(ages.map((a) => a.toLowerCase()))].slice(0, 6).join(', ');
    }

    // Félag og mótshaldari
    const norm = (s) => s.toLowerCase().replace(/ungmennafélagið|ungmennafélag|umf\.?|íþróttafélagið|íf\.?|golfklúbburinn|gk\.?|hestamannafélagið|hmf\.?/g, '').replace(/[^a-záðéíóúýþæö0-9 ]/g, '').trim();
    const lower = text.toLowerCase();
    const club = clubs.find((c) => lower.includes(c.label.toLowerCase()))
      || clubs.find((c) => { const n = norm(c.label); return n.length > 3 && new RegExp('(umf\\.?|ungmennafélag\\w*|íþróttafélag\\w*|golfklúbb\\w*|hestamannafélag\\w*|félag\\w*)\\s+' + n.replace(/ /g, '\\s+') + '\\b', 'i').test(text); });
    f.club_id = club ? club.value : '';
    f.organizer = label('mótshaldari|umsjón|skipuleggjandi|framkvæmd|haldari') || (club ? club.label : '');

    // Lýsing: allur textinn sem málsgreinar, tenglar virkir
    f.description = text.trim().split(/\n\s*\n/).map((p) => '<p>' + escHtml(p.trim()).replace(/\n/g, '<br>')
      .replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)])/g, '<a href="$1">$1</a>') + '</p>').join('\n');
    return f;
  }

  const evForm = document.querySelector('form.edit-form[action^="/stjorn/vidburdir/"]');
  if (evForm && document.getElementById('f_starts_at')) {
    const isNew = evForm.getAttribute('action').endsWith('/nytt');
    const panel = document.createElement('details');
    panel.className = 'ai-fill';
    panel.open = isNew;
    panel.innerHTML = '<summary>Lesa úr texta</summary>'
      + '<p class="help">Límdu inn tölvupóst, auglýsingu eða frétt um viðburðinn eða námskeiðið. Kerfið les dagsetningar, tíma, stað, skráningarfrest og tengla úr textanum og fyllir út reitina hér fyrir neðan. Farðu yfir allt áður en þú vistar.</p>'
      + '<div class="field"><label for="ai-fill-text">Texti til að lesa</label><textarea id="ai-fill-text" rows="7" placeholder="Límdu textann hér…"></textarea></div>'
      + '<div class="ai-fill-row"><button type="button" class="btn">Fylla út reiti</button><span class="ai-fill-msg" role="status"></span></div>';
    evForm.prepend(panel);
    const area = panel.querySelector('textarea');
    const msg = panel.querySelector('.ai-fill-msg');
    panel.querySelector('button').addEventListener('click', () => {
      const text = area.value.trim();
      msg.className = 'ai-fill-msg';
      if (!text) { msg.textContent = 'Límdu fyrst inn texta.'; return; }
      const clubSel = document.getElementById('f_club_id');
      const clubs = clubSel ? [...clubSel.options].filter((o) => o.value).map((o) => ({ value: o.value, label: o.textContent.trim() })) : [];
      const fields = parseEvent(text, clubs);
      document.querySelectorAll('.field.ai-filled').forEach((el) => el.classList.remove('ai-filled'));
      let n = 0;
      for (const [name, value] of Object.entries(fields)) {
        if (!value) continue;
        const el = document.getElementById('f_' + name);
        if (!el) continue;
        if (name === 'description' && window.tinymce?.get('f_description')) window.tinymce.get('f_description').setContent(value);
        else if (el.tagName === 'SELECT') { if (![...el.options].some((o) => o.value === value)) continue; el.value = value; }
        else el.value = value;
        el.dispatchEvent(new Event('change', { bubbles: true }));
        (el.closest('.field') || el).classList.add('ai-filled');
        n++;
      }
      msg.classList.add(n ? 'ok' : 'bad');
      msg.textContent = n ? `${n} reitir fylltir út og merktir með gulu. Farðu yfir þá, lagaðu ef þarf og vistaðu.` : 'Engar upplýsingar fundust í textanum.';
    });
  }

  // Síur í listum uppfærast strax þegar valið er
  // Umferð: tímabil uppfærir Frá og Til og sækir síðuna; breytt dagsetning þýðir „Velja dagsetningar“
  document.querySelectorAll('form[data-period-form]').forEach((form) => {
    const sel = form.querySelector('select[name="timabil"]');
    const fra = form.querySelector('input[name="fra"]');
    const til = form.querySelector('input[name="til"]');
    if (!sel || !fra || !til) return;
    sel.addEventListener('change', () => {
      if (sel.value === 'sjalf') { fra.focus(); return; }
      const end = til.max || new Date().toISOString().slice(0, 10);
      const d = new Date(end + 'T00:00:00Z');
      d.setUTCDate(d.getUTCDate() - (Number(sel.value) - 1));
      fra.value = d.toISOString().slice(0, 10);
      til.value = end;
      form.submit();
    });
    [fra, til].forEach((inp) => inp.addEventListener('change', () => { sel.value = 'sjalf'; }));
  });
  document.querySelectorAll('select[data-autosubmit]').forEach((sel) => sel.addEventListener('change', () => sel.form.submit()));

  // Afrita slóð
  document.querySelectorAll('[data-copy]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const url = location.origin + btn.dataset.copy;
      try { await navigator.clipboard.writeText(url); btn.textContent = 'Afritað!'; } catch { prompt('Slóð:', url); }
    });
  });

  // Staðfesting fyrir eyðingu o.fl.
  document.querySelectorAll('form[data-confirm]').forEach((f) => {
    f.addEventListener('submit', (e) => confirmSubmit(e, f.dataset.confirm));
  });

  // Slóð búin til úr titli á nýrri síðu
  const src = document.querySelector('[data-slug-source]');
  const target = document.querySelector('[data-slug-target]');
  if (src && target && !target.value) {
    const map = { á: 'a', é: 'e', í: 'i', ó: 'o', ú: 'u', ý: 'y', ð: 'd', þ: 'th', æ: 'ae', ö: 'o' };
    let touched = false;
    target.addEventListener('input', () => { touched = true; });
    src.addEventListener('input', () => {
      if (touched) return;
      target.value = src.value.toLowerCase().replace(/[áéíóúýðþæö]/g, (c) => map[c]).normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    });
  }

  // Vara við ef farið er af síðu með óvistuðum breytingum
  const form = document.querySelector('form.edit-form');
  if (form) {
    let dirty = false;
    let saving = false;
    form.addEventListener('input', () => { dirty = true; });
    window.tinymce?.on?.('AddEditor', ({ editor }) => editor.on('change', () => { dirty = true; }));
    // Vistun: ritillinn getur merkt breytingu um leið og hann skrifar textann í formið, svo vistun er merkt sérstaklega
    // (þegar formið er í raun sent) og þá er aldrei varað við.
    // Forskoðun (opnast í nýjum flipa) er ekki vistun: þá er áfram varað við ef farið er af síðunni
    let previewing = false;
    form.addEventListener('formdata', () => { if (!previewing) saving = true; });
    window.addEventListener('submit', (e) => {
      if (e.target !== form) return;
      previewing = !!e.submitter?.hasAttribute('data-preview');
      if (previewing) { setTimeout(() => { previewing = false; }); return; }
      setTimeout(() => { if (!e.defaultPrevented) saving = true; });
    }, true);
    window.addEventListener('beforeunload', (e) => { if (dirty && !saving) { e.preventDefault(); e.returnValue = ''; } });
    window.addEventListener('pageshow', () => { saving = false; });
  }
})();

// Fólk á undirsíðum deilda (stjórn, þjálfarar): einn í hverri línu, sýnt nema síðan sé „Texti“
document.querySelectorAll('[data-people]').forEach((box) => {
  const list = box.querySelector('[data-person-list]');
  const tpl = box.querySelector('template[data-person-template]');
  const roles = box.querySelector('datalist');
  const field = box.closest('.field');
  const kind = document.querySelector('#f_kind');
  box.querySelector('[data-person-add]').addEventListener('click', () => {
    list.appendChild(tpl.content.cloneNode(true));
    list.lastElementChild.querySelector('input').focus();
  });
  list.addEventListener('click', (e) => {
    const b = e.target.closest('[data-person-remove]');
    if (b) b.closest('[data-person]').remove();
  });
  const sync = () => {
    const k = kind ? kind.value : 'stjorn';
    if (field) { field.hidden = !k; const l = field.querySelector(':scope > label'); if (l) l.textContent = k === 'thjalfarar' ? 'Þjálfarar' : 'Stjórnarmenn'; }
    const names = (k === 'thjalfarar' ? roles.dataset.rolesThjalfarar : roles.dataset.rolesStjorn).split('|');
    roles.replaceChildren(...names.map((n) => Object.assign(document.createElement('option'), { value: n })));
    box.querySelectorAll('[data-person] label:first-child span').forEach((s) => { s.textContent = k === 'thjalfarar' ? 'Hlutverk / flokkur' : 'Staða'; });
    if (!list.children.length && k) list.appendChild(tpl.content.cloneNode(true));
  };
  if (kind) kind.addEventListener('change', sync);
  sync();
});

// Myndaskoðari: myndir í skráasafni, albúmum, forskoðunum og tenglar á myndir opnast í glugga í vafranum
// (í stað nýs flipa) með örvum á milli mynda síðunnar. Útlitið (.lightbox) er í stadlar.css.
(() => {
  const isImg = (u) => /\.(jpe?g|png|gif|webp|avif|svg)(\?|$)/i.test(u || '');
  const SEL = 'main a[href], .photo-grid img, img.preview';
  const zoomables = () => [...document.querySelectorAll(SEL)].filter((el) => {
    if (el.closest('.lightbox, .media-picker, .mp-grid, .side, nav')) return false;
    if (el.tagName === 'A') return !el.classList.contains('btn') && isImg(el.getAttribute('href'));
    if (el.closest('a')) return false;
    return !el.hidden && !!el.getAttribute('src');
  });
  const srcOf = (el) => el.tagName === 'A' ? el.href : el.src;
  const captionOf = (el) => {
    const fig = el.closest('figure');
    const cap = fig?.querySelector('.photo-caption')?.value || fig?.querySelector('figcaption span')?.textContent;
    return (cap || el.textContent || el.getAttribute('alt') || '').trim();
  };
  document.addEventListener('mouseover', (e) => {
    const el = e.target.closest(SEL);
    if (el && zoomables().includes(el)) el.classList.add('zoomable');
  });
  let box = null, items = [], idx = 0, opener = null;
  const svg = (d) => `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
  const show = (i) => {
    idx = (i + items.length) % items.length;
    const img = box.querySelector('img');
    img.src = srcOf(items[idx]);
    img.alt = captionOf(items[idx]);
    box.querySelector('p').textContent = captionOf(items[idx]);
    box.querySelector('.lb-count').textContent = items.length > 1 ? `${idx + 1} / ${items.length}` : '';
  };
  const close = () => { box?.remove(); box = null; document.body.classList.remove('lb-open'); opener?.focus(); };
  const open = (el) => {
    items = zoomables();
    opener = el;
    box = document.createElement('div');
    box.className = 'lightbox';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', 'Myndaskoðari');
    box.innerHTML = `<img alt=""><p></p><span class="lb-count"></span><button type="button" class="lb-close" aria-label="Loka">${svg('M6 6l12 12M18 6L6 18')}</button>` +
      (items.length > 1 ? `<button type="button" class="lb-prev" aria-label="Fyrri mynd">${svg('M15 6l-6 6 6 6')}</button><button type="button" class="lb-next" aria-label="Næsta mynd">${svg('M9 6l6 6-6 6')}</button>` : '');
    box.querySelector('.lb-close').onclick = close;
    box.querySelector('.lb-prev')?.addEventListener('click', () => show(idx - 1));
    box.querySelector('.lb-next')?.addEventListener('click', () => show(idx + 1));
    box.addEventListener('click', (ev) => { if (ev.target === box) close(); });
    let x0 = null;
    box.addEventListener('touchstart', (ev) => { x0 = ev.touches[0].clientX; }, { passive: true });
    box.addEventListener('touchend', (ev) => { if (x0 === null) return; const dx = ev.changedTouches[0].clientX - x0; if (Math.abs(dx) > 50) show(idx + (dx < 0 ? 1 : -1)); x0 = null; });
    document.body.appendChild(box);
    document.body.classList.add('lb-open');
    show(Math.max(0, items.indexOf(el)));
    box.querySelector('.lb-close').focus();
  };
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const el = e.target.closest(SEL);
    if (!el || !zoomables().includes(el)) return;
    e.preventDefault();
    open(el);
  });
  document.addEventListener('keydown', (e) => {
    if (!box) return;
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    if (e.key === 'ArrowLeft') show(idx - 1);
    if (e.key === 'ArrowRight') show(idx + 1);
  });
})();

// Merking reits tengd reitnum (for/id) þar sem hún vantar, t.d. í reitum sem bætt er við forma
(() => {
  let n = 0;
  const link = (root) => root.querySelectorAll('.field > label:not([for])').forEach((l) => {
    if (l.querySelector('input, select, textarea')) return;
    const c = l.parentElement.querySelector(':scope > input:not([type=hidden]), :scope > select, :scope > textarea');
    if (!c) return;
    if (!c.id) c.id = 'fld-' + (++n);
    l.htmlFor = c.id;
  });
  link(document);
  new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((x) => { if (x.nodeType === 1) link(x.parentElement || x); }))).observe(document.body, { childList: true, subtree: true });
})();

// Sjóðir: reglur sjóðs sem er valinn, hámarksstyrkur skv. reglum og talning iðkendalista
(() => {
  const form = document.querySelector('.fund-form');
  if (form) {
    const sel = form.querySelector('[data-fund-select]');
    const cost = form.querySelector('[data-max-cost]');
    const travel = form.querySelector('[name=travel]');
    const out = form.querySelector('[data-max-out]');
    const num = (v) => Number(String(v || '').replace(/[^\d]/g, '')) || 0;
    const fmt = (n) => n.toLocaleString('de-DE') + ' kr.';
    const update = () => {
      const f = sel.value;
      form.querySelectorAll('[data-fund-rule]').forEach((p) => { p.hidden = p.dataset.fundRule !== f; });
      form.querySelectorAll('[data-fund-only]').forEach((p) => { p.hidden = p.dataset.fundOnly !== f; });
      const c = num(cost.value);
      let max = null;
      if (f === 'taekja') max = Math.floor(c * 0.6);
      if (f === 'ferda') max = travel.value === 'keppni' ? Math.min(Math.floor(c * 0.4), 50000) : Math.floor(c * 0.4);
      out.textContent = max != null && c ? `Hámark skv. reglum: ${fmt(max)}` : '';
    };
    [sel, cost, travel].forEach((x) => x && x.addEventListener('input', update));
    sel.addEventListener('change', update);
    update();
  }
  // Kennitölur eru aðeins taldar hér; reiturinn hefur ekkert name og er aldrei sendur
  document.querySelectorAll('[data-count-list]').forEach((ta) => {
    const form = ta.closest('form');
    const out = form.querySelector('[data-count-out]');
    ta.addEventListener('input', () => {
      const seen = new Set(); let sum = 0, lines = 0;
      for (const line of ta.value.split(/\r?\n/)) {
        const cols = line.split(/\t|;/).map((s) => s.trim());
        const kt = cols.map((c) => c.replace(/[\s-]/g, '')).find((c) => /^\d{10}$/.test(c));
        if (!kt) continue;
        lines++; seen.add(kt);
        const amount = cols.filter((c) => c.replace(/[\s-]/g, '') !== kt)
          .map((c) => Number(c.replace(/kr\.?/i, '').replace(/\./g, '').replace(/\s/g, '').replace(',', '.'))).find((n) => Number.isFinite(n) && n > 0);
        if (amount) sum += Math.round(amount);
      }
      if (!lines) { out.textContent = ''; return; }
      form.querySelector('[data-count-idk]').value = String(seen.size);
      form.querySelector('[data-count-sum]').value = sum.toLocaleString('de-DE');
      out.textContent = `${lines} línur: ${seen.size} iðkendur (hver kennitala talin einu sinni), ${sum.toLocaleString('de-DE')} kr. í æfingagjöld. Tölurnar hafa verið færðar í reitina fyrir neðan.`;
    });
    // Tæma listann áður en formið er sent, til öryggis
    form.addEventListener('submit', () => { ta.value = ''; });
  });
})();

// Tillögulistar (input með list="…"): innbyggði listi vafrans lítur ólíkt út eftir vöfrum og fylgir ekki staðlinum,
// svo hann er sýndur sem fellilisti í útliti vefumsjónar (.combo-list). Leitað er í heitum óháð há- og lágstöfum og
// kommum; örvar, Enter og Escape virka. Reitir sem bætast við síðar (t.d. nýr þjálfari) fá listann þegar smellt er í þá.
(() => {
  const fold = (s) => String(s).toLocaleLowerCase('is').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ð/g, 'd').replace(/þ/g, 'th').replace(/æ/g, 'ae').replace(/ö/g, 'o');
  const pop = document.createElement('ul');
  pop.className = 'combo-list';
  pop.id = 'combo-list';
  pop.setAttribute('role', 'listbox');
  pop.hidden = true;
  document.body.append(pop);
  let input = null, active = -1, items = [];

  const optionsOf = (el) => {
    const dl = document.getElementById(el.dataset.comboList);
    return dl ? [...dl.querySelectorAll('option')].map((o) => ({ value: o.value, label: o.textContent.trim() !== o.value ? o.textContent.trim() : '' })).filter((o) => o.value) : [];
  };
  const close = () => { pop.hidden = true; if (input) input.setAttribute('aria-expanded', 'false'); active = -1; };
  const place = () => {
    if (!input || pop.hidden) return;
    const r = input.getBoundingClientRect();
    const below = window.innerHeight - r.bottom - 12, above = r.top - 12;
    const up = below < 180 && above > below;
    pop.style.left = `${Math.max(8, r.left)}px`;
    pop.style.minWidth = `${r.width}px`;
    pop.style.maxHeight = `${Math.min(320, up ? above : below)}px`;
    pop.style.top = up ? '' : `${r.bottom + 4}px`;
    pop.style.bottom = up ? `${window.innerHeight - r.top + 4}px` : '';
  };
  const mark = () => {
    [...pop.children].forEach((li, i) => { li.classList.toggle('on', i === active); li.setAttribute('aria-selected', String(i === active)); });
    pop.children[active]?.scrollIntoView({ block: 'nearest' });
    if (input) input.setAttribute('aria-activedescendant', active >= 0 ? `combo-opt-${active}` : '');
  };
  const show = (el) => {
    input = el;
    const q = fold(el.value.trim());
    const all = optionsOf(el);
    const have = new Set([...document.querySelectorAll(`input[data-combo-list="${el.dataset.comboList}"][name="${el.name}"]`)].filter((x) => x !== el).map((x) => fold(x.value.trim())));
    items = all.filter((o) => !have.has(fold(o.value)) && (!q || fold(o.value + ' ' + o.label).includes(q)) && fold(o.value) !== q).slice(0, 60);
    if (!items.length) { close(); return; }
    pop.innerHTML = items.map((o, i) => `<li id="combo-opt-${i}" role="option" aria-selected="false">${o.value.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)}${o.label ? `<small>${o.label.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)}</small>` : ''}</li>`).join('');
    active = -1;
    pop.hidden = false;
    el.setAttribute('aria-expanded', 'true');
    place();
  };
  const choose = (i) => {
    if (!input || !items[i]) return;
    input.value = items[i].value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    close();
  };
  const upgrade = (el) => {
    if (el.dataset.comboList || !el.getAttribute('list')) return;
    el.dataset.comboList = el.getAttribute('list');
    el.removeAttribute('list');
    el.setAttribute('role', 'combobox');
    el.setAttribute('aria-autocomplete', 'list');
    el.setAttribute('aria-controls', 'combo-list');
    el.setAttribute('aria-expanded', 'false');
    el.autocomplete = 'off';
  };
  document.querySelectorAll('input[list]').forEach(upgrade);
  new MutationObserver(() => document.querySelectorAll('input[list]').forEach(upgrade)).observe(document.body, { childList: true, subtree: true });
  document.addEventListener('focusin', (e) => { const el = e.target; if (el instanceof HTMLInputElement && el.dataset.comboList) show(el); else if (!pop.contains(el)) close(); });
  document.addEventListener('input', (e) => { const el = e.target; if (el instanceof HTMLInputElement && el.dataset.comboList && el === document.activeElement) show(el); });
  document.addEventListener('click', (e) => { const el = e.target; if (el instanceof HTMLInputElement && el.dataset.comboList && pop.hidden) show(el); });
  document.addEventListener('keydown', (e) => {
    const el = e.target;
    if (!(el instanceof HTMLInputElement) || !el.dataset.comboList) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (pop.hidden) { show(el); if (pop.hidden) return; }
      e.preventDefault();
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      mark();
    } else if (e.key === 'Enter' && !pop.hidden && active >= 0) { e.preventDefault(); choose(active); }
    else if (e.key === 'Escape' && !pop.hidden) { e.preventDefault(); close(); }
    else if (e.key === 'Tab') close();
  });
  document.addEventListener('focusout', (e) => { if (e.target === input) setTimeout(() => { if (document.activeElement !== input) close(); }, 0); });
  pop.addEventListener('mousedown', (e) => { e.preventDefault(); const li = e.target.closest('li'); if (li) choose([...pop.children].indexOf(li)); });
  pop.addEventListener('mousemove', (e) => { const li = e.target.closest('li'); const i = li ? [...pop.children].indexOf(li) : -1; if (i !== active && i >= 0) { active = i; mark(); } });
  window.addEventListener('scroll', place, { passive: true, capture: true });
  window.addEventListener('resize', place);
})();

// Enskur vefur: „Þýða allan vefinn“ fer í gegnum allar síður vefkortsins, tvær í einu, og sýnir framvindu
(() => {
  const btn = document.querySelector('[data-en-all]');
  const status = document.querySelector('[data-en-status]');
  if (!btn || !status) return;
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    status.textContent = 'Sæki lista yfir síður…';
    let paths = [];
    try { paths = await (await fetch('/stjorn/enska/slodir')).json(); } catch { status.textContent = 'Ekki tókst að sækja lista yfir síður.'; btn.disabled = false; return; }
    let done = 0, fresh = 0, failed = 0;
    const next = async () => {
      while (paths.length) {
        const path = paths.shift();
        try {
          const r = await fetch('/stjorn/enska/thyda', { method: 'POST', body: new URLSearchParams({ path }) });
          if (r.ok) fresh += (await r.json()).n || 0; else failed++;
        } catch { failed++; }
        done++;
        status.textContent = `${done} síður yfirfarnar, ${paths.length} eftir. ${fresh} nýir textar þýddir.`;
      }
    };
    const total = paths.length;
    await Promise.all([next(), next()]);
    status.textContent = `Lokið: ${total} síður yfirfarnar og ${fresh} nýir textar þýddir.${failed ? ` ${failed} síður tókst ekki að þýða; reyndu aftur síðar.` : ''}`;
    btn.disabled = false;
  });
})();
