// Valmynd á farsíma, sía á félögum og myndaskoðari
(() => {
  const toggle = document.querySelector('.menu-toggle');
  const nav = document.getElementById('valmynd');
  if (toggle && nav) {
    toggle.addEventListener('click', () => {
      const open = nav.classList.toggle('open');
      toggle.setAttribute('aria-expanded', String(open));
    });
    nav.querySelectorAll('.sub-toggle').forEach((b) => b.addEventListener('click', () => {
      const open = b.closest('li').classList.toggle('sub-open');
      b.setAttribute('aria-expanded', String(open));
    }));
    // Undirvalmynd þess hluta sem þú ert í er opin
    nav.querySelector('li.has-sub > a.on')?.parentElement.querySelector('.sub-toggle')?.click();
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && nav.classList.contains('open')) { nav.classList.remove('open'); toggle.setAttribute('aria-expanded', 'false'); toggle.focus(); } });
  }

  document.querySelectorAll('[data-filter]').forEach((input) => {
    const items = [...document.querySelectorAll(input.dataset.filter)];
    const empty = input.dataset.empty ? document.querySelector(input.dataset.empty) : null;
    // Öll orð í leitinni þurfa að koma fyrir (hástafir skipta ekki máli)
    const norm = (t) => t.toLowerCase().replace(/\s+/g, ' ');
    const filter = () => {
      const words = norm(input.value).trim().split(' ').filter(Boolean);
      let shown = 0;
      items.forEach((el) => {
        const text = norm(el.dataset.text || el.textContent);
        el.hidden = !words.every((w) => text.includes(w));
        if (!el.hidden) shown++;
        // Felligluggar sem passa við leit opnast; þeir lokast aftur þegar leitin er hreinsuð
        if (el.tagName === 'DETAILS') {
          if (words.length && !el.hidden && !el.open) { el.open = true; el.dataset.autoOpened = '1'; }
          if (!words.length && el.dataset.autoOpened) { el.open = false; delete el.dataset.autoOpened; }
        }
      });
      if (empty) empty.hidden = shown > 0;
    };
    input.addEventListener('input', filter);
    if (input.value) filter();
  });

  // Finndu félag: val á íþróttagrein leitar strax
  document.querySelectorAll('select[data-fill-q]').forEach((sel) => {
    sel.addEventListener('change', () => { if (sel.value) { sel.form.q.value = sel.value; sel.form.submit(); } });
  });

  // Síur sem uppfærast strax þegar valið er
  document.querySelectorAll('select[data-autosubmit]').forEach((sel) => sel.addEventListener('change', () => sel.form.submit()));

  document.querySelectorAll('select[data-link-select]').forEach((select) => {
    select.value = '';
    select.disabled = false;
    select.addEventListener('change', () => {
      if (!select.value) return;
      const url = new URL(select.value, location.href);
      if (url.protocol === 'https:' || url.protocol === 'http:') location.assign(url);
    });
  });

  const sectionForm = document.querySelector('[data-section-search]');
  const sectionResults = document.getElementById('section-results');
  if (sectionForm && sectionResults) {
    const input = sectionForm.elements.namedItem('q');
    const submit = sectionForm.querySelector('button');
    const status = sectionForm.querySelector('[data-section-status]');
    const dynamicSelects = sectionForm.querySelectorAll('select[data-refresh-options]');
    let timer;
    let active;

    const cancelSearch = () => {
      clearTimeout(timer);
      active?.abort();
      sectionResults.removeAttribute('aria-busy');
    };

    async function refresh() {
      cancelSearch();
      const controller = new AbortController();
      active = controller;
      const url = new URL(sectionForm.action);
      for (const [name, value] of new FormData(sectionForm)) {
        if (value.trim()) url.searchParams.set(name, value.trim());
      }
      sectionResults.setAttribute('aria-busy', 'true');
      try {
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok) throw new Error('Leit tókst ekki');
        const html = new DOMParser().parseFromString(await response.text(), 'text/html');
        const results = html.getElementById('section-results');
        if (!results) throw new Error('Niðurstöður leitar vantar');
        if (controller.signal.aborted) return;
        for (const select of dynamicSelects) {
          const next = html.getElementById(select.id);
          if (next && next.innerHTML !== select.innerHTML) {
            select.replaceChildren(...next.options);
          }
        }
        sectionResults.replaceChildren(...results.childNodes);
        status.classList.add('sr');
        status.textContent = `${results.dataset.count} niðurstöður á síðunni.`;
        submit.hidden = true;
        history.replaceState(history.state, '', url);
      } catch (error) {
        if (controller.signal.aborted) return;
        status.classList.remove('sr');
        status.textContent = 'Ekki tókst að uppfæra leitina. Ýttu á Leita til að reyna aftur.';
        submit.hidden = false;
      } finally {
        if (active === controller) sectionResults.removeAttribute('aria-busy');
      }
    }

    const queueSearch = () => {
      cancelSearch();
      timer = setTimeout(refresh, 160);
    };
    input.addEventListener('input', event => { if (!event.isComposing) queueSearch(); });
    input.addEventListener('compositionstart', cancelSearch);
    input.addEventListener('compositionend', queueSearch);
    sectionForm.querySelectorAll('select').forEach(select => select.addEventListener('change', refresh));
    sectionForm.addEventListener('submit', event => {
      if (!submit.hidden) return;
      event.preventDefault();
      refresh();
    });
    submit.hidden = true;
  }

  // Opna fellikafla sem vísað er á með # (t.d. eldra héraðsþing)
  const openHash = () => { const el = location.hash && document.getElementById(decodeURIComponent(location.hash.slice(1))); if (el && el.tagName === 'DETAILS') { el.open = true; el.scrollIntoView(); } };
  openHash(); window.addEventListener('hashchange', openHash);
  // Opinn felligluggi fær eigin slóð (#kafli) svo hægt sé að deila honum
  document.querySelectorAll('details.acc[id]').forEach((d) => d.addEventListener('toggle', () => {
    if (d.open) history.replaceState(null, '', '#' + d.id);
    else if (location.hash === '#' + d.id) history.replaceState(null, '', location.pathname + location.search);
  }));

  // Myndaskoðari: myndir í albúmum, aðalmyndir frétta/viðburða og allar myndir í texta opnast í glugga
  // með örvum á milli mynda síðunnar. Mynd í tengli á aðra síðu eða skjal (t.d. PDF) heldur tenglinum.
  const isImg = (u) => /\.(jpe?g|png|gif|webp|avif)(\?|$)/i.test(u || '');
  const items = [];
  const gallery = document.querySelector('[data-gallery]');
  if (gallery) gallery.querySelectorAll('a').forEach((a) => items.push({ el: a, src: a.href, caption: a.dataset.caption || '' }));
  document.querySelectorAll('.lead-img img, .prose img').forEach((img) => {
    if (img.closest('[data-gallery]') || img.naturalWidth && img.naturalWidth < 80) return;
    const link = img.closest('a');
    if (link && !isImg(link.getAttribute('href'))) return;
    const target = link || img;
    target.classList.add('zoomable');
    if (!link) { img.tabIndex = 0; img.setAttribute('role', 'button'); img.setAttribute('aria-label', 'Stækka mynd' + (img.alt ? ': ' + img.alt : '')); }
    items.push({ el: target, src: link ? link.href : (img.currentSrc || img.src), caption: img.alt || img.title || '' });
  });
  if (items.length) {
    let idx = 0;
    let box = null;
    const show = (i) => {
      idx = (i + items.length) % items.length;
      box.querySelector('img').src = items[idx].src;
      box.querySelector('img').alt = items[idx].caption;
      box.querySelector('p').textContent = items[idx].caption;
      box.querySelector('.lb-count').textContent = items.length > 1 ? `${idx + 1} / ${items.length}` : '';
    };
    const close = () => { box?.remove(); box = null; document.body.classList.remove('lb-open'); items[idx]?.el.focus(); };
    const open = (i) => {
      box = document.createElement('div');
      box.className = 'lightbox';
      box.setAttribute('role', 'dialog');
      box.setAttribute('aria-modal', 'true');
      box.setAttribute('aria-label', 'Myndaskoðari');
      const svg = (d) => `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
      box.innerHTML = `<img alt=""><p></p><span class="lb-count"></span><button class="lb-close" aria-label="Loka">${svg('M6 6l12 12M18 6L6 18')}</button>` +
        (items.length > 1 ? `<button class="lb-prev" aria-label="Fyrri mynd">${svg('M15 6l-6 6 6 6')}</button><button class="lb-next" aria-label="Næsta mynd">${svg('M9 6l6 6-6 6')}</button>` : '');
      box.querySelector('.lb-close').onclick = close;
      box.querySelector('.lb-prev')?.addEventListener('click', () => show(idx - 1));
      box.querySelector('.lb-next')?.addEventListener('click', () => show(idx + 1));
      box.addEventListener('click', (ev) => { if (ev.target === box) close(); });
      // Strokið til hliðar á snertiskjá
      let x0 = null;
      box.addEventListener('touchstart', (ev) => { x0 = ev.touches[0].clientX; }, { passive: true });
      box.addEventListener('touchend', (ev) => { if (x0 === null) return; const dx = ev.changedTouches[0].clientX - x0; if (Math.abs(dx) > 50) show(idx + (dx < 0 ? 1 : -1)); x0 = null; });
      document.body.appendChild(box);
      document.body.classList.add('lb-open');
      show(i);
      box.querySelector('.lb-close').focus();
    };
    items.forEach((it, i) => {
      it.el.addEventListener('click', (e) => { e.preventDefault(); open(i); });
      if (it.el.tagName === 'IMG') it.el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(i); } });
    });
    document.addEventListener('keydown', (e) => {
      if (!box) return;
      if (e.key === 'Escape') close();
      if (e.key === 'ArrowLeft') show(idx - 1);
      if (e.key === 'ArrowRight') show(idx + 1);
    });
  }

  // Flipar undir síðuhaus (t.d. Félagið): ein lína sem rennur til hliðar, örvar og skuggi ef meira er til hliðar
  document.querySelectorAll('.section-tabs').forEach((nav) => {
    const ul = nav.querySelector('ul');
    const wrap = nav.querySelector('.wrap');
    const svg = (d) => `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
    const mk = (cls, label, d, dir) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'tabs-arrow ' + cls; b.setAttribute('aria-label', label); b.tabIndex = -1; b.innerHTML = svg(d);
      b.addEventListener('click', () => ul.scrollBy({ left: dir * ul.clientWidth * 0.7 }));
      wrap.appendChild(b);
    };
    mk('prev', 'Fyrri flipar', 'M15 6l-6 6 6 6', -1);
    mk('next', 'Fleiri flipar', 'M9 6l6 6-6 6', 1);
    const update = () => {
      nav.classList.toggle('more-left', ul.scrollLeft > 4);
      nav.classList.toggle('more-right', ul.scrollLeft + ul.clientWidth < ul.scrollWidth - 4);
    };
    const on = ul.querySelector('a.on');
    if (on) ul.scrollLeft = Math.max(0, on.parentElement.offsetLeft - ul.clientWidth / 2 + on.offsetWidth / 2);
    ul.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    update();
  });
})();

// Deilihnappar á fréttum, viðburðum, úrslitum og albúmum
document.querySelectorAll('.share-bar').forEach((bar) => {
  const url = bar.dataset.shareUrl, title = bar.dataset.shareTitle;
  bar.querySelector('[data-share-fb]')?.addEventListener('click', (e) => {
    const w = window.open(e.currentTarget.href, 'fbshare', 'width=640,height=560,noopener=no');
    if (w) e.preventDefault();
  });
  const copy = bar.querySelector('[data-share-copy]');
  copy?.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(url); } catch { window.prompt('Afritaðu hlekkinn:', url); return; }
    const label = copy.querySelector('span'); const old = label.textContent;
    label.textContent = 'Hlekkur afritaður'; setTimeout(() => { label.textContent = old; }, 2000);
  });
  const nat = bar.querySelector('[data-share-native]');
  if (nat && navigator.share && matchMedia('(pointer: coarse)').matches) {
    nat.hidden = false;
    nat.addEventListener('click', () => navigator.share({ title, url }).catch(() => {}));
  }
});

// Stjórnendaborði: birtist efst á vefnum þegar notandi er innskráður í vefumsjón (sbr. hamar_stika-vísbendinguna).
// Síðurnar sjálfar eru eins fyrir alla (og má geyma í skyndiminni); borðinn er sóttur sér og heimildin athuguð á þjóninum.
(() => {
  if (!/(?:^|;\s*)hamar_stika=1/.test(document.cookie) || window.top !== window) return;
  fetch('/stjorn/stika?slod=' + encodeURIComponent(location.pathname), { credentials: 'same-origin', cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => {
      if (!d?.ok) return;
      const el = (tag, attrs = {}, ...kids) => {
        const n = document.createElement(tag);
        for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
        n.append(...kids);
        return n;
      };
      const svg = (path) => {
        const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
        s.innerHTML = path;
        return s;
      };
      const ICON = {
        home: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
        plus: '<path d="M12 5v14M5 12h14"/>',
        edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M14 6l4 4"/>',
      };
      const bar = el('div', { class: 'admin-bar', role: 'navigation', 'aria-label': 'Stjórnendaborði' });
      const left = el('div', { class: 'admin-bar-l' });
      left.append(el('a', { href: '/stjorn' }, svg(ICON.home), el('span', {}, 'Vefumsjón')));
      if (d.add?.length) {
        const menu = el('details', { class: 'admin-bar-new' },
          el('summary', {}, svg(ICON.plus), el('span', {}, 'Nýtt')),
          el('div', { class: 'admin-bar-menu' }, ...d.add.map((a) => el('a', { href: a.href }, a.label))));
        document.addEventListener('click', (e) => { if (!menu.contains(e.target)) menu.open = false; });
        left.append(menu);
      }
      if (d.edit) left.append(el('a', { href: d.edit.href, class: 'admin-bar-edit' }, svg(ICON.edit), el('span', {}, d.edit.label)));
      const right = el('div', { class: 'admin-bar-r' });
      right.append(el('span', { class: 'admin-bar-user' }, 'Halló, ' + d.name));
      const out = el('form', { method: 'post', action: '/stjorn/utskra' }, el('button', { type: 'submit' }, 'Útskrá'));
      right.append(out);
      bar.append(left, right);
      document.body.prepend(bar);
      document.documentElement.classList.add('has-admin-bar');
    })
    .catch(() => {});
})();

// Fundargerðir og skjöl: texti skjals opnast í glugga á síðunni í stað þess að sækja Word-skjalið.
// PDF opnast í sama glugga á breiðum skjá; í síma er PDF-tengillinn opnaður venjulega.
(() => {
  const dlg = document.querySelector('[data-doc-dialog]');
  if (!dlg || typeof dlg.showModal !== 'function') return;
  const body = dlg.querySelector('[data-doc-dialog-body]');
  const title = dlg.querySelector('[data-doc-dialog-title]');
  const pageLink = dlg.querySelector('[data-doc-dialog-page]');
  let opener = null;
  const open = (a, html, href) => {
    opener = a;
    title.textContent = a.dataset.docTitle || a.textContent.trim();
    pageLink.href = href;
    body.innerHTML = html;
    dlg.showModal();
    body.scrollTop = 0;
    body.focus();
  };
  document.addEventListener('click', async (ev) => {
    const a = ev.target.closest('a[data-doc-open], a[data-doc-pdf]');
    if (!a || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
    if (a.dataset.docPdf) {
      if (window.matchMedia('(max-width: 720px)').matches) return;
      ev.preventDefault();
      const f = document.createElement('iframe');
      f.className = 'doc-pdf'; f.src = a.dataset.docPdf; f.title = a.dataset.docTitle || '';
      open(a, '', a.dataset.docPdf);
      body.appendChild(f);
      return;
    }
    ev.preventDefault();
    open(a, '<p class="muted">Sæki skjalið …</p>', a.getAttribute('href'));
    try {
      const r = await fetch(a.dataset.docOpen, { headers: { Accept: 'text/html' } });
      if (!r.ok) throw new Error(String(r.status));
      body.innerHTML = await r.text();
    } catch {
      body.innerHTML = '<p>Ekki tókst að sækja skjalið. <a href="' + a.getAttribute('href') + '">Opna það sem síðu</a>.</p>';
    }
  });
  dlg.querySelector('[data-doc-dialog-close]').addEventListener('click', () => dlg.close());
  // Smellt utan við gluggann lokar honum
  dlg.addEventListener('click', (ev) => { if (ev.target === dlg) dlg.close(); });
  dlg.addEventListener('close', () => { body.innerHTML = ''; if (opener) opener.focus(); });
})();

// Handbók: leitin felur kafla sem passa ekki og samsvarandi línur í efnisyfirliti
(() => {
  const root = document.querySelector('[data-handbook]');
  if (!root) return;
  const form = root.querySelector('form');
  const input = root.querySelector('input[type="search"]');
  const status = root.querySelector('[data-hb-status]');
  const sections = [...root.querySelectorAll('.hb-section')];
  const fold = (t) => t.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  const texts = sections.map((s) => fold(s.textContent));
  const tocItems = new Map(sections.map((s) => [s.id, root.querySelector(`.hb-toc a[href="#${CSS.escape(s.id)}"]`)?.parentElement]));
  // Hnappurinn „Efnisyfirlit“ birtist þegar efnisyfirlitið er komið úr sýn
  const toc = root.querySelector('.hb-toc');
  const totop = root.querySelector('[data-hb-totop]');
  if (toc && totop && 'IntersectionObserver' in window) {
    new IntersectionObserver(([e]) => { totop.hidden = e.isIntersecting || e.boundingClientRect.top > 0; }).observe(toc);
  }
  form.addEventListener('submit', (ev) => { ev.preventDefault(); sections.find((s) => !s.hidden)?.scrollIntoView(); });
  input.addEventListener('input', () => {
    const words = fold(input.value).split(/\s+/).filter(Boolean);
    let shown = 0;
    sections.forEach((s, i) => {
      const hit = words.every((w) => texts[i].includes(w));
      s.hidden = !hit;
      const li = tocItems.get(s.id);
      if (li) li.hidden = !hit;
      if (hit) shown++;
    });
    status.hidden = !words.length;
    status.textContent = !words.length ? '' : shown ? `${shown} ${shown === 1 ? 'kafli passar' : 'kaflar passa'} við leitina.` : 'Enginn kafli passar við leitina.';
  });
})();

// Óskalisti: gestir merkja við plöntur með hjarta. Listinn er geymdur í vafranum (localStorage);
// hver merking er líka skráð nafnlaust á þjóninum svo starfsfólk sjái hvað er vinsælast.
(() => {
  const KEY = 'flora-oskalisti';
  const read = () => {
    try { const v = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; } catch { return []; }
  };
  const write = (list) => { try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* einkavafri o.fl. */ } };
  const track = (slug, on) => {
    try { fetch('/api/oskalisti', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ slug, on }), keepalive: true }).catch(() => {}); } catch { /* ekkert */ }
  };
  const paint = () => {
    const list = new Set(read());
    document.querySelectorAll('[data-wish]').forEach((b) => {
      const on = list.has(b.dataset.wish);
      b.setAttribute('aria-pressed', String(on));
      b.classList.toggle('on', on);
      b.title = on ? 'Taka af óskalistanum' : 'Setja á óskalistann';
      const t = b.querySelector('[data-wish-text]');
      if (t) t.textContent = on ? 'Á óskalistanum' : 'Setja á óskalistann';
    });
    document.querySelectorAll('[data-wish-count]').forEach((el) => { el.textContent = String(list.size); el.hidden = list.size === 0; });
  };

  const box = document.querySelector('[data-wish-list]');
  const items = box && box.querySelector('[data-wish-items]');
  const listState = () => {
    if (!box) return;
    const n = items.children.length;
    box.querySelector('[data-wish-empty]').hidden = n > 0;
    box.querySelector('[data-wish-actions]').hidden = n === 0;
  };
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  const card = (p) => {
    const li = el('li', 'plant-card');
    const btn = el('button', 'wish-btn');
    btn.type = 'button'; btn.dataset.wish = p.slug; btn.setAttribute('aria-label', `Taka ${p.name} af óskalistanum`);
    btn.innerHTML = '<svg class="icon" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20s-7.5-4.6-7.5-10.1A4.4 4.4 0 0112 7.4a4.4 4.4 0 017.5 2.5C19.5 15.4 12 20 12 20z"/></svg>';
    const a = el('a'); a.href = '/planta/' + encodeURIComponent(p.slug);
    const imgBox = el('span', 'plant-img');
    const img = el('img'); img.alt = ''; img.loading = 'lazy';
    if (p.image) img.src = p.image; else { img.src = '/img/flora-takn.png'; img.className = 'ph'; }
    imgBox.append(img);
    if (p.in_stock === 'til') imgBox.append(el('span', 'stock-tag', 'Til núna'));
    const txt = el('span', 'plant-txt');
    txt.append(el('strong', '', p.name));
    if (p.latin) txt.append(el('em', '', p.latin));
    const meta = [p.category, p.height].filter(Boolean).join(' · ');
    if (meta) txt.append(el('small', '', meta));
    a.append(imgBox, txt);
    li.append(btn, a);
    return li;
  };
  if (box) {
    const list = read();
    if (list.length) {
      fetch('/api/oskalisti?s=' + encodeURIComponent(list.join(',')))
        .then((r) => r.json())
        .then((rows) => { rows.forEach((p) => items.append(card(p))); paint(); listState(); })
        .catch(listState);
    } else listState();
    box.querySelector('[data-wish-clear]').addEventListener('click', () => {
      read().forEach((slug) => track(slug, false));
      write([]); items.replaceChildren(); paint(); listState();
    });
  }

  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-wish]');
    if (!b) return;
    e.preventDefault();
    const slug = b.dataset.wish;
    const list = read();
    const i = list.indexOf(slug);
    const on = i < 0;
    if (on) list.unshift(slug); else list.splice(i, 1);
    write(list);
    track(slug, on);
    if (!on && items && items.contains(b)) { b.closest('li').remove(); listState(); }
    paint();
  });
  // Leit og síur skipta út plöntulistanum án þess að hlaða síðunni: merkja hjörtun upp á nýtt
  const results = document.getElementById('section-results');
  if (results) new MutationObserver(paint).observe(results, { childList: true, subtree: true });
  paint();
})();
