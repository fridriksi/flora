// Skipulag æfinga í vafranum: vikutafla með draga og sleppa, lifandi athugasemdir og sjálfvirk röðun.
// Byggt í /js/skipulag.js af scripts/build-static.mjs. Notar sömu reglur og þjónninn (src/skipulag.ts).
import { type PlanItem, type PlanGroup, type Conflict, type Window, type AgeBand, placeClass, placeRank, findConflicts, findHints, conflictKey, dayWindow, bandName, bandLabel, schedule, DAYS, DAYS_SHORT, toMin, toTime, endMin } from './skipulag';

type Data = { plan: { id: number; window: Window }; items: PlanItem[]; groups: PlanGroup[]; bands: AgeBand[]; coachHours?: Record<string, [number, number]>; space?: Record<number, number>; weekdaysOnly?: Record<number, boolean>; dismissed?: string[]; capacities: Record<string, number>; slugs: Record<string, string> };

const PX = 1.2;   // pixlar á mínútu (72 px á klukkustund)
const STEP = 15;  // æfingar smella á 15 mínútna bil
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

// Hópform: „+ Bæta við þjálfara“
document.querySelectorAll<HTMLButtonElement>('[data-sk-add-coach]').forEach((btn) => btn.addEventListener('click', () => {
  const inputs = btn.closest('[data-sk-coaches]')!.querySelectorAll<HTMLInputElement>('input[name="coach"]');
  const last = inputs[inputs.length - 1];
  const next = last.cloneNode() as HTMLInputElement;
  next.value = '';
  next.setAttribute('aria-label', `Þjálfari ${inputs.length + 1}`);
  last.after(next);
  next.focus();
}));

// Skref 4: vistað í bakgrunni (bæta við hópi, fjarlægja, velja deild) og aðeins formið endurnýjað,
// svo síðan haldist kyrr á sama stað í stað þess að hlaðast upp á nýtt og fara efst.
async function smoothSubmit(form: HTMLFormElement, submitter: HTMLElement | null, extra?: [string, string]) {
  if (form.getAttribute('aria-busy') === 'true') return;
  const anchor = submitter?.closest<HTMLElement>('[id]') ?? null;
  const anchorId = anchor?.id, anchorTop = anchor?.getBoundingClientRect().top ?? 0;
  const fd = submitter instanceof HTMLButtonElement ? new FormData(form, submitter) : new FormData(form);
  if (extra) fd.set(extra[0], extra[1]);
  const action = submitter?.getAttribute('value') ?? '';
  const before = new Set([...form.querySelectorAll<HTMLInputElement>('input[name$=".name"]')].map((i) => i.name));
  // Hnappar heita „action“, svo form.action vísar á þá en ekki slóðina: lesa eigindið beint
  const target = new URL(form.getAttribute('action') || location.href, location.href);
  form.setAttribute('aria-busy', 'true');
  try {
    const res = await fetch(target, { method: 'POST', body: fd, credentials: 'same-origin' });
    const url = new URL(res.url);
    if (!res.ok || url.searchParams.has('villa') || url.pathname !== target.pathname) { location.href = res.url; return; }
    const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
    const fresh = doc.querySelector<HTMLFormElement>(`form[action="${form.getAttribute('action')}"]`);
    if (!fresh) { location.href = res.url; return; }
    // DOMParser keyrir ekki JavaScript, svo <noscript>-efni yrði annars að raunverulegum hnöppum
    fresh.querySelectorAll('noscript').forEach((n) => n.remove());
    form.replaceChildren(...[...fresh.childNodes].map((n) => document.importNode(n, true)));
    // „Vistað.“ eins og eftir venjulega vistun
    form.parentElement?.querySelectorAll(':scope > .flash.ok').forEach((f) => f.remove());
    const saved = doc.querySelector('.flash.ok');
    if (saved && !extra) form.before(document.importNode(saved, true));
    // Sama hluti síðunnar helst á sama stað á skjánum
    const again = anchorId ? document.getElementById(anchorId) : null;
    if (again) window.scrollBy(0, again.getBoundingClientRect().top - anchorTop);
    // Nýr hópur: bendill fer beint í heiti hans
    if (action.startsWith('new:')) {
      const added = [...form.querySelectorAll<HTMLInputElement>('input[name$=".name"]')].find((i) => !before.has(i.name));
      added?.focus({ preventScroll: true });
      added?.select();
    }
  } catch { form.submit(); return; }
  finally { form.removeAttribute('aria-busy'); }
}
document.addEventListener('submit', (e) => {
  const form = e.target as HTMLFormElement;
  if (!form.matches('[data-sk-smooth]')) return;
  const sub = (e as SubmitEvent).submitter as HTMLButtonElement | null;
  if (!sub || !(sub.name === 'action' || (sub.name === 'go' && sub.value === 'stay'))) return;
  if (!form.reportValidity()) { e.preventDefault(); return; }
  e.preventDefault();
  void smoothSubmit(form, sub);
});
// Deildir í skrefi 4: vista strax þegar hakað er við, svo hópatöflurnar birtist.
// Þjálfarar hóps (skref 5): þegar skrifað er í síðasta auða reitinn bætist strax við nýr auður reitur fyrir næsta þjálfara
document.addEventListener('input', (e) => {
  const el = e.target as HTMLInputElement;
  const cell = el.closest?.('.sk-coach-cell');
  if (!cell || !el.value.trim()) return;
  const inputs = [...cell.querySelectorAll<HTMLInputElement>('input')];
  if (inputs[inputs.length - 1] !== el) return;
  const next = el.cloneNode(false) as HTMLInputElement;
  next.value = ''; next.removeAttribute('value'); next.removeAttribute('id'); next.removeAttribute('aria-activedescendant'); next.setAttribute('aria-expanded', 'false');
  next.placeholder = 'Bæta við þjálfara';
  next.setAttribute('aria-label', (el.getAttribute('aria-label') ?? '').replace(/^Þjálfari \d+/, `Þjálfari ${inputs.length + 1}`));
  cell.appendChild(next);
});
document.addEventListener('change', (e) => {
  const cb = (e.target as HTMLElement).closest<HTMLInputElement>('[data-sk-autosave]');
  const form = cb?.form; if (!cb || !form) return;
  if (form.matches('[data-sk-smooth]')) { void smoothSubmit(form, cb, ['go', 'stay']); return; }
  const stay = document.createElement('button'); stay.name = 'go'; stay.value = 'stay'; stay.hidden = true;
  form.append(stay); form.requestSubmit(stay);
});
// Sjálfvirk vistun í skrefunum: vistað í bakgrunni við hverja breytingu, og þegar farið er af síðunni
// (t.d. smellt á fyrra skref) er óvistuð breyting send áður. Hlutar merktir data-sk-live (t.d. tímar þjálfara)
// eru endurnýjaðir eftir vistun ef bendillinn er ekki í þeim.
const auto = document.querySelector<HTMLFormElement>('form[data-sk-auto]');
if (auto) {
  const target = new URL(auto.getAttribute('action') || location.href, location.href);
  const status = (t: string) => { const el = auto.querySelector<HTMLElement>('[data-sk-saved]'); if (el) el.textContent = t; };
  let dirty = false, saving: Promise<void> | null = null, again = false;
  const body = () => { const fd = new FormData(auto); fd.set('go', 'stay'); fd.delete('action'); return fd; };
  const save = async (): Promise<void> => {
    if (saving) { again = true; return saving; }
    dirty = false;
    status('Vista …');
    saving = (async () => {
      try {
        const res = await fetch(target, { method: 'POST', body: body(), credentials: 'same-origin' });
        if (!res.ok) throw new Error(String(res.status));
        const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
        auto.querySelectorAll<HTMLElement>('[data-sk-live][id]').forEach((el) => {
          const fresh = doc.getElementById(el.id);
          if (fresh && !el.contains(document.activeElement)) el.replaceWith(document.importNode(fresh, true));
        });
        const t = new Date();
        status(`Vistað sjálfkrafa kl. ${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`);
      } catch { dirty = true; status('Ekki tókst að vista. Reyni aftur við næstu breytingu.'); }
    })();
    await saving;
    saving = null;
    if (again) { again = false; await save(); }
  };
  auto.addEventListener('input', () => { dirty = true; status('Óvistaðar breytingar …'); });
  auto.addEventListener('change', (e) => {
    const t = e.target as HTMLElement;
    if (t.closest('[data-sk-autosave]')) return; // deildir í skrefi 4: formið er endurnýjað sérstaklega
    void save();
  });
  // Farið af síðunni með tengli (skref, slóð, valmynd): klára vistun fyrst
  document.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement).closest<HTMLAnchorElement>('a[href]');
    if (!a || a.target || e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || (!dirty && !saving)) return;
    e.preventDefault();
    void save().finally(() => { location.href = a.href; });
  });
  // Síðasta vörn: síða lokuð eða farið til baka í vafranum
  window.addEventListener('pagehide', () => { if (dirty) { navigator.sendBeacon(target, body()); dirty = false; } });
  // Venjuleg innsending (Áfram, Til baka, Vista) vistar allt hvort sem er
  auto.addEventListener('submit', () => { dirty = false; });
}
const dataEl = document.getElementById('sk-data');
// Skref 6: heiti og aldursbil flokka uppfærast um leið og aldri er breytt
const bandTable = document.querySelector<HTMLTableElement>('.sk-band-rows');
if (bandTable) {
  const relabel = () => {
    const rows = [...bandTable.tBodies[0].rows];
    const real = rows.map((r) => ({ r, upTo: Number(r.querySelector<HTMLInputElement>('input[name=band_upto]')!.value) }))
      .filter((x) => x.r.querySelector<HTMLInputElement>('input[name=band_upto]')!.value !== '' && x.upTo >= 2);
    const sorted = [...real].sort((a, b) => a.upTo - b.upTo);
    const bands = sorted.map((x) => ({ upTo: Math.min(x.upTo, 99), from: '', until: '' }));
    for (const r of rows) {
      const k = sorted.findIndex((x) => x.r === r);
      const cell = r.cells[0];
      cell.innerHTML = k < 0 ? '<span class="help">Bættu við flokki</span>' : `<strong>${esc(bandName(bands, k))}</strong><div class="help">${esc(bandLabel(bands, k))}</div>`;
    }
  };
  bandTable.addEventListener('input', (e) => { if ((e.target as HTMLInputElement).name === 'band_upto') relabel(); });
}

if (dataEl) board(JSON.parse(dataEl.textContent || '{}') as Data);

function board(data: Data) {
  const root = document.querySelector<HTMLElement>('[data-sk-board]')!;
  const summary = document.querySelector<HTMLElement>('[data-sk-summary]')!;
  const status = document.querySelector<HTMLElement>('[data-sk-status]')!;
  const base = `/stjorn/skipulag/${data.plan.id}`;
  const items = data.items;
  const ctx = { capacity: (loc: string) => data.capacities[loc.trim().toLowerCase()] ?? 1, bands: data.bands ?? [], coachHours: data.coachHours ?? {}, space: data.space ?? {}, weekdaysOnly: data.weekdaysOnly ?? {} };
  const win = data.plan.window;
  const filter = { location: '', club: '' };

  // Tímaás: frá fyrsta mögulega tíma til síðasta, heilar klukkustundir
  // Í dagssýn miðast ásinn við þann dag (reiknað í render)
  let lo = 0, hi = 24 * 60;
  function axis(days: number[]) {
    const wins = days.map((d) => dayWindow(win, d)), its = items.filter((i) => days.includes(i.day));
    lo = Math.floor(Math.min(...wins.map((w) => w[0]), ...its.map((i) => toMin(i.start_time)).filter(Number.isFinite)) / 60) * 60;
    hi = Math.ceil(Math.max(...wins.map((w) => w[1]), ...its.map(endMin).filter(Number.isFinite)) / 60) * 60;
  }
  const y = (m: number) => (m - lo) * PX;

  const visible = (i: PlanItem) => (!filter.location || i.location.trim() === filter.location) && (!filter.club || String(i.club_id) === filter.club);
  let conflicts: Conflict[] = [];

  // Dagssýn: 0 = öll vikan, 1–7 = einn dagur. Munað í vafranum fyrir þessa töflu.
  const viewKey = `sk-view-${data.plan.id}`;
  let view = 0;
  try { const v = Number(localStorage.getItem(viewKey)); if (v >= 0 && v <= 7) view = v; } catch { /* engin geymsla */ }
  const bar = document.createElement('div');
  bar.className = 'sk-view';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'Sýn');
  root.before(bar);
  function setView(v: number) {
    view = v;
    try { localStorage.setItem(viewKey, String(v)); } catch { /* engin geymsla */ }
    render();
  }
  bar.addEventListener('click', (e) => {
    const v = (e.target as HTMLElement).closest<HTMLElement>('[data-view]')?.dataset.view;
    if (v != null) setView(Number(v));
  });
  root.addEventListener('click', (e) => {
    const v = (e.target as HTMLElement).closest<HTMLElement>('.sk-col-h [data-view]')?.dataset.view;
    if (v != null) { e.preventDefault(); setView(Number(v)); }
  });
  function renderBar() {
    const prev = view ? (view === 1 ? 7 : view - 1) : 0, next = view ? (view === 7 ? 1 : view + 1) : 0;
    bar.innerHTML = `<button type="button" class="btn small${view ? ' ghost' : ''}" data-view="0" aria-pressed="${!view}">Vika</button>` +
      [1, 2, 3, 4, 5, 6, 7].map((d) => `<button type="button" class="btn small${view === d ? '' : ' ghost'}" data-view="${d}" aria-pressed="${view === d}" title="${DAYS[d]}">${DAYS_SHORT[d]}</button>`).join('') +
      (view ? `<span class="sk-view-step"><button type="button" class="btn ghost small" data-view="${prev}" aria-label="Fyrri dagur: ${DAYS[prev]}">‹ ${DAYS_SHORT[prev]}</button><button type="button" class="btn ghost small" data-view="${next}" aria-label="Næsti dagur: ${DAYS[next]}">${DAYS_SHORT[next]} ›</button></span>` : '');
  }

  const KIND_ORDER = ['place-grass', 'place-hall', 'place-swim', 'place-gym', 'place-other', ''];
  const KIND_NAME: Record<string, string> = { 'place-grass': 'Gervigras', 'place-hall': 'Íþróttahús', 'place-swim': 'Sund', 'place-gym': 'Hamarsport', 'place-other': 'Annað', '': 'Án staðar' };

  function render() {
    renderBar();
    axis(view ? [view] : [1, 2, 3, 4, 5, 6, 7]);
    // Hundsaðar athugasemdir og ábendingar sjást ekki fyrr en einhver æfinganna er færð (þá breytist lykillinn)
    const all = [...findConflicts(items, ctx), ...findHints(items, ctx)];
    const active = all.filter((k) => !dismissed.has(conflictKey(k, items)));
    const hidden = all.length - active.length;
    conflicts = active.filter((k) => k.level !== 'hint');
    const bad = new Map<number, string[]>(), hint = new Map<number, string[]>();
    for (const k of active) for (const id of k.ids) { const m = k.level === 'hint' ? hint : bad; m.set(id, [...(m.get(id) ?? []), k.message]); }
    const shown = items.filter(visible);
    const shownIds = new Set(shown.map((i) => i.id));
    const list = active.filter((k) => k.ids.some((id) => shownIds.has(id))).sort((a, b) => (a.level === 'hint' ? 1 : 0) - (b.level === 'hint' ? 1 : 0));
    const nErr = list.filter((k) => k.level !== 'hint').length, nHint = list.length - nErr;

    summary.className = 'sk-summary ' + (nErr ? 'has' : nHint ? 'hint' : 'none');
    const head = [nErr && `${nErr} ${nErr === 1 ? 'athugasemd' : 'athugasemdir'}`, nHint && `${nHint} ${nHint === 1 ? 'ábending' : 'ábendingar'}`].filter(Boolean).join(' og ');
    summary.innerHTML = `<h3>${head || 'Engar athugasemdir'}</h3>` +
      (list.length ? `<ul class="sk-conflicts">${list.map((k) => `<li><span class="pill ${k.level === 'hint' ? 'pending' : 'rejected'}">${esc(k.label)}</span> ${esc(k.message)} <button type="button" class="linklike sk-jump" data-jump="${k.ids[0]}">Sýna</button> · <button type="button" class="linklike" data-dismiss="${esc(conflictKey(k, items))}">Hundsa</button></li>`).join('')}</ul>` : '<p class="help">Engin skörun á aldri, þjálfurum eða stöðum.</p>') +
      (hidden ? `<p class="help">${hidden} ${hidden === 1 ? 'hundsuð' : 'hundsaðar'}. <button type="button" class="linklike" data-dismiss-clear>Sýna aftur</button></p>` : '');

    const hours: string[] = [];
    for (let m = lo; m <= hi; m += 60) hours.push(`<span style="top:${y(m)}px">${toTime(m)}</span>`);
    // Dagssýn skiptist í dálka eftir tegund staðar (gervigras, íþróttahús, sund …) ef þær eru fleiri en ein
    const kinds = [...new Set(items.map((i) => placeClass(i.location)))].sort((a, b) => KIND_ORDER.indexOf(a) - KIND_ORDER.indexOf(b));
    const kindName = (k: string) => {
      const names = [...new Set(items.filter((i) => placeClass(i.location) === k).map((i) => i.location))];
      return names.length === 1 && names[0] ? names[0] : KIND_NAME[k] ?? 'Annað';
    };
    const panes: { d: number; kind: string | null }[] = view
      ? (kinds.length > 1 ? kinds.map((kind) => ({ d: view, kind })) : [{ d: view, kind: null }])
      : [1, 2, 3, 4, 5, 6, 7].map((d) => ({ d, kind: null }));
    const cols = panes.map(({ d, kind }) => {
      const [ws, we] = dayWindow(win, d);
      const off = `<i class="sk-off" style="top:0;height:${Math.max(0, y(ws))}px"></i><i class="sk-off" style="top:${y(we)}px;bottom:0"></i>`;
      const dayItems = shown.filter((i) => i.day === d && (kind == null || placeClass(i.location) === kind)).sort((a, b) => toMin(a.start_time) - toMin(b.start_time) || endMin(b) - endMin(a));
      // Æfingar sem skarast fá hver sína rás hlið við hlið
      // Innan hverrar þyrpingar raðast staðir frá vinstri: gervigras, íþróttahús, sund (placeRank)
      const lane = new Map<number, number>(), lanes = new Map<number, number>();
      let cluster: PlanItem[] = [], clusterEnd = -1;
      const flush = () => {
        const rows: PlanItem[][] = [];
        for (const c of [...cluster].sort((a, b) => placeRank(a.location) - placeRank(b.location) || toMin(a.start_time) - toMin(b.start_time) || endMin(b) - endMin(a))) {
          let l = rows.findIndex((r) => r.every((o) => endMin(o) <= toMin(c.start_time) || endMin(c) <= toMin(o.start_time)));
          if (l < 0) { l = rows.length; rows.push([]); }
          rows[l].push(c); lane.set(c.id, l);
        }
        for (const c of cluster) lanes.set(c.id, Math.max(1, rows.length));
        cluster = [];
      };
      for (const i of dayItems) {
        if (toMin(i.start_time) >= clusterEnd) { flush(); clusterEnd = -1; }
        cluster.push(i); clusterEnd = Math.max(clusterEnd, endMin(i));
      }
      flush();
      const blocks = dayItems.map((i) => {
        const n = lanes.get(i.id)!, l = lane.get(i.id)!;
        const notes = bad.get(i.id) ?? hint.get(i.id);
        return `<a class="sk-block ${placeClass(i.location)}${bad.has(i.id) ? ' bad' : hint.has(i.id) ? ' hint' : ''}${n >= (view ? 6 : 3) ? ' narrow' : ''}" href="${base}/${i.id}" data-id="${i.id}" data-sport="${esc(data.slugs[i.club_id] ?? '')}"
          style="top:${y(toMin(i.start_time))}px;height:${Math.max(18, (endMin(i) - toMin(i.start_time)) * PX - 2)}px;left:calc(${(l / n) * 100}% + 2px);width:calc(${100 / n}% - 4px)"
          title="${esc(`${i.group_name} (${i.club}), ${i.start_time}–${i.end_time}${i.location ? ', ' + i.location : ''}${i.coach ? '. Þjálfari: ' + i.coach : ''}${notes ? '\n\n' + notes.join('\n') : ''}`)}"
          aria-label="${esc(`${DAYS[i.day]} ${i.start_time}–${i.end_time}: ${i.group_name}, ${i.club}${notes ? '. Athugasemd: ' + notes.join(' ') : ''}`)}">
          <b>${esc(i.start_time)}–${esc(i.end_time)}</b> <strong>${esc(i.group_name)}</strong>
          <span>${esc(i.club ?? '')}${i.age ? ' · ' + esc(i.age) : ''}</span>${i.coach ? `<span>${esc(i.coach)}</span>` : ''}
        </a>`;
      }).join('');
      if (kind != null) return `<div class="sk-col sk-pane ${kind}" data-kind="${kind || 'none'}"><div class="sk-col-h" title="${DAYS[d]}: ${esc(kindName(kind))}">${esc(kindName(kind))}</div><div class="sk-col-body" data-day="${d}" style="height:${y(hi)}px">${off}${blocks}</div></div>`;
      return `<div class="sk-col"><div class="sk-col-h">${view ? DAYS[d] : `<button type="button" class="linklike" data-view="${d}" title="Sýna aðeins ${DAYS[d].toLowerCase()}">${DAYS[d]}</button>`}</div><div class="sk-col-body" data-day="${d}" style="height:${y(hi)}px">${off}${blocks}</div></div>`;
    }).join('');
    root.innerHTML = `<div class="sk-grid${view ? ' day' : ''}" style="--cols:${view ? panes.length : 7}"><div class="sk-axis"><div class="sk-col-h"></div><div class="sk-axis-body" style="height:${y(hi)}px">${hours.join('')}</div></div>${cols}</div>`;
  }

  // ---------- Draga og sleppa ----------
  let drag: { item: PlanItem; el: HTMLElement; ghost?: HTMLElement; dx: number; dy: number; x0: number; y0: number; len: number; target?: { day: number; start: number } } | null = null;
  let suppressClick = false;

  root.addEventListener('pointerdown', (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('.sk-block');
    if (!el || e.button !== 0) return;
    const item = items.find((i) => i.id === Number(el.dataset.id));
    if (!item) return;
    const r = el.getBoundingClientRect();
    drag = { item, el, dx: e.clientX - r.left, dy: e.clientY - r.top, x0: e.clientX, y0: e.clientY, len: endMin(item) - toMin(item.start_time) };
    el.setPointerCapture(e.pointerId);
  });
  root.addEventListener('pointermove', (e) => {
    if (!drag) return;
    if (!drag.ghost) {
      if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 5) return;
      const g = drag.el.cloneNode(true) as HTMLElement;
      const r = drag.el.getBoundingClientRect();
      g.classList.add('sk-ghost'); g.style.width = r.width + 'px'; g.style.height = r.height + 'px'; g.style.left = '0'; g.style.top = '0';
      document.body.append(g);
      drag.ghost = g; drag.el.classList.add('sk-dragging');
    }
    e.preventDefault();
    // Skruna þegar dregið er að efri eða neðri brún skjásins
    if (e.clientY < 60) window.scrollBy(0, -24); else if (e.clientY > window.innerHeight - 60) window.scrollBy(0, 24);
    drag.ghost.style.transform = `translate(${e.clientX - drag.dx}px, ${e.clientY - drag.dy}px)`;
    const col = document.elementsFromPoint(e.clientX, e.clientY).find((n) => (n as HTMLElement).dataset?.day) as HTMLElement | undefined;
    root.querySelectorAll('.sk-col-body.over').forEach((n) => n.classList.remove('over'));
    if (!col) { drag.target = undefined; return; }
    col.classList.add('over');
    const top = col.getBoundingClientRect().top;
    let start = Math.round((lo + (e.clientY - drag.dy - top) / PX) / STEP) * STEP;
    start = Math.max(lo, Math.min(start, hi - drag.len));
    drag.target = { day: Number(col.dataset.day), start };
    drag.ghost.querySelector('b')!.textContent = `${DAYS[drag.target.day].slice(0, 3)} ${toTime(start)}–${toTime(start + drag.len)}`;
  });
  const endDrag = (e: PointerEvent) => {
    if (!drag) return;
    const d = drag; drag = null;
    root.querySelectorAll('.sk-col-body.over').forEach((n) => n.classList.remove('over'));
    if (!d.ghost) return; // smellur, ekki dregið: tengillinn opnar æfinguna
    d.ghost.remove(); d.el.classList.remove('sk-dragging');
    suppressClick = true; setTimeout(() => (suppressClick = false), 0);
    if (e.type === 'pointerup' && d.target && (d.target.day !== d.item.day || d.target.start !== toMin(d.item.start_time))) move(d.item, d.target.day, d.target.start);
  };
  root.addEventListener('pointerup', endDrag);
  root.addEventListener('pointercancel', endDrag);
  root.addEventListener('click', (e) => { if (suppressClick && (e.target as HTMLElement).closest('.sk-block')) e.preventDefault(); }, true);
  root.addEventListener('dragstart', (e) => e.preventDefault()); // tenglar eiga ekki að dragast eins og slóðir

  async function move(item: PlanItem, day: number, start: number) {
    const before = { day: item.day, start_time: item.start_time, end_time: item.end_time };
    const len = endMin(item) - toMin(item.start_time);
    Object.assign(item, { day, start_time: toTime(start), end_time: toTime(start + len) });
    const had = conflicts.filter((k) => k.ids.includes(item.id)).length;
    render();
    const now = conflicts.filter((k) => k.ids.includes(item.id)).length;
    status.textContent = `Vista ${item.group_name}…`;
    try {
      const res = await fetch(`${base}/${item.id}/faera`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ day, start_time: toTime(start) }) });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
      status.textContent = `${item.group_name} færð á ${DAYS[day].toLowerCase()} kl. ${item.start_time}–${item.end_time}.` +
        (now ? ` ${now} ${now === 1 ? 'athugasemd' : 'athugasemdir'}.` : had ? ' Engin skörun lengur.' : '');
    } catch (err) {
      Object.assign(item, before);
      render();
      status.textContent = `Ekki tókst að vista færsluna: ${(err as Error).message}`;
    }
  }

  // Hundsa athugasemd eða ábendingu (vistað með töflunni)
  const dismissed = new Set<string>(data.dismissed ?? []);
  async function saveDismissed(body: object) {
    try {
      const res = await fetch(`${base}/hundsa`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (!res.ok) throw new Error(res.statusText);
    } catch (err) { status.textContent = `Ekki tókst að vista: ${(err as Error).message}`; }
  }
  summary.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const key = t.closest<HTMLElement>('[data-dismiss]')?.dataset.dismiss;
    if (key) { dismissed.add(key); render(); status.textContent = 'Hundsað. Ef æfingin er færð kemur ný athugasemd.'; void saveDismissed({ key }); return; }
    if (t.closest('[data-dismiss-clear]')) { dismissed.clear(); render(); void saveDismissed({ clear: true }); return; }
  });
  summary.addEventListener('click', (e) => {
    const id = (e.target as HTMLElement).closest<HTMLElement>('[data-jump]')?.dataset.jump;
    // Í dagssýn: opna daginn sem æfingin er á
    const it = id ? items.find((i) => i.id === Number(id)) : undefined;
    if (it && view && it.day !== view) setView(it.day);
    const el = id && root.querySelector<HTMLElement>(`.sk-block[data-id="${id}"]`);
    if (el) { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); el.focus({ preventScroll: true }); el.classList.add('flash-hit'); setTimeout(() => el.classList.remove('flash-hit'), 1600); }
  });
  document.querySelectorAll<HTMLSelectElement>('[data-sk-filter]').forEach((sel) => sel.addEventListener('change', () => {
    filter[sel.dataset.skFilter as 'location' | 'club'] = sel.value;
    render();
  }));

  // ---------- Samþykkja og raða ----------
  async function rada(replace: boolean, btn: HTMLButtonElement) {
    if (replace) {
      const msg = 'Raða öllum æfingum hópanna upp á nýtt? Færslur sem þú hefur gert á æfingum hópanna tapast. Stakar æfingar haldast.';
      // Staðfestingargluggi vefumsjónar (admin.js); gluggi vafrans ef hann vantar
      const ask = (window as unknown as { askConfirm?: (m: string) => Promise<boolean> }).askConfirm;
      if (!(await (ask ? ask(msg) : Promise.resolve(confirm(msg))))) return;
    }
    btn.disabled = true;
    status.textContent = 'Raða…';
    const keep = replace ? items.filter((i) => i.group_id == null) : items;
    const r = schedule(data.groups, keep, ctx, win);
    try {
      const res = await fetch(`${base}/rada`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ replace, items: r.placed.map((i) => ({ group_id: i.group_id, day: i.day, start_time: i.start_time })) }) });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
      location.href = `${base}?radad=${r.placed.length}&arekstrar=${r.withConflicts}#tafla`;
    } catch (err) {
      btn.disabled = false;
      status.textContent = `Ekki tókst að vista röðunina: ${(err as Error).message}`;
    }
  }
  document.querySelector<HTMLButtonElement>('[data-sk-rada]')?.addEventListener('click', (e) => rada(false, e.currentTarget as HTMLButtonElement));
  document.querySelector<HTMLButtonElement>('[data-sk-rada-allt]')?.addEventListener('click', (e) => rada(true, e.currentTarget as HTMLButtonElement));

  render();
}
