// Valmynd á farsíma, sía á félögum og myndaskoðari
(() => {
  const toggle = document.querySelector('.menu-toggle');
  const nav = document.getElementById('valmynd');
  if (toggle && nav) {
    toggle.addEventListener('click', () => {
      const open = nav.classList.toggle('open');
      toggle.setAttribute('aria-expanded', String(open));
    });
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

  const gallery = document.querySelector('[data-gallery]');
  if (gallery) {
    const links = [...gallery.querySelectorAll('a')];
    let idx = 0;
    let box = null;
    const show = (i) => {
      idx = (i + links.length) % links.length;
      box.querySelector('img').src = links[idx].href;
      box.querySelector('img').alt = links[idx].dataset.caption || '';
      box.querySelector('p').textContent = links[idx].dataset.caption || '';
    };
    const close = () => { box?.remove(); box = null; links[idx]?.focus(); };
    gallery.addEventListener('click', (e) => {
      const a = e.target.closest('a');
      if (!a) return;
      e.preventDefault();
      box = document.createElement('div');
      box.className = 'lightbox';
      box.setAttribute('role', 'dialog');
      box.setAttribute('aria-label', 'Myndaskoðari');
      const svg = (d) => `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
      box.innerHTML = `<img alt=""><p></p><button class="lb-close" aria-label="Loka">${svg('M6 6l12 12M18 6L6 18')}</button><button class="lb-prev" aria-label="Fyrri mynd">${svg('M15 6l-6 6 6 6')}</button><button class="lb-next" aria-label="Næsta mynd">${svg('M9 6l6 6-6 6')}</button>`;
      box.querySelector('.lb-close').onclick = close;
      box.querySelector('.lb-prev').onclick = () => show(idx - 1);
      box.querySelector('.lb-next').onclick = () => show(idx + 1);
      box.addEventListener('click', (ev) => { if (ev.target === box) close(); });
      document.body.appendChild(box);
      show(links.indexOf(a));
      box.querySelector('.lb-close').focus();
    });
    document.addEventListener('keydown', (e) => {
      if (!box) return;
      if (e.key === 'Escape') close();
      if (e.key === 'ArrowLeft') show(idx - 1);
      if (e.key === 'ArrowRight') show(idx + 1);
    });
  }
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
