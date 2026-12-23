// Word-skjal (.docx) í einfalt HTML: málsgreinar, feitletrun, skáletrun, undirstrikun, listar sem málsgreinar og töflur.
// Notað þegar skjali er hlaðið upp í vefumsjón svo það opnist á vefnum án niðurhals. Myndir og snið eru ekki tekin með.
// Gamla .doc-sniðið (fyrir 2007) er ekki stutt hér. Vista þarf slík skjöl sem .docx eða PDF.

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unxml = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

/** Les eina skrá úr zip-safni (central directory) */
async function unzipEntry(buf: ArrayBuffer, name: string): Promise<string | null> {
  const v = new DataView(buf);
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65557); i--) if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) return null;
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (v.getUint32(p, true) !== 0x02014b50) return null;
    const method = v.getUint16(p + 10, true), csize = v.getUint32(p + 20, true);
    const nlen = v.getUint16(p + 28, true), xlen = v.getUint16(p + 30, true), clen = v.getUint16(p + 32, true), off = v.getUint32(p + 42, true);
    const fname = dec.decode(new Uint8Array(buf, p + 46, nlen));
    if (fname === name) {
      const start = off + 30 + v.getUint16(off + 26, true) + v.getUint16(off + 28, true);
      const data = new Uint8Array(buf, start, csize);
      if (method === 0) return dec.decode(data);
      if (method !== 8) return null;
      const out = new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')));
      return dec.decode(await out.arrayBuffer());
    }
    p += 46 + nlen + xlen + clen;
  }
  return null;
}

function runs(xml: string): string {
  let html = '';
  for (const r of xml.match(/<w:r[ >][\s\S]*?<\/w:r>|<w:hyperlink[\s\S]*?<\/w:hyperlink>/g) ?? []) {
    if (r.startsWith('<w:hyperlink')) { html += runs(r.replace(/^<w:hyperlink[^>]*>|<\/w:hyperlink>$/g, '')); continue; }
    const props = r.match(/<w:rPr>([\s\S]*?)<\/w:rPr>/)?.[1] ?? '';
    const on = (tag: string) => new RegExp(`<w:${tag}(?:\\s+w:val="(?!0|false|none)[^"]*")?\\s*/>`).test(props);
    let t = '';
    for (const m of r.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:(tab|br|cr)\b[^>]*\/>/g)) t += m[1] !== undefined ? esc(unxml(m[1])) : m[2] === 'tab' ? ' ' : '<br>';
    if (!t) continue;
    if (on('u')) t = `<u>${t}</u>`;
    if (on('i')) t = `<em>${t}</em>`;
    if (on('b')) t = `<strong>${t}</strong>`;
    html += t;
  }
  return html.replace(/<\/strong><strong>|<\/em><em>|<\/u><u>/g, '');
}

const para = (p: string) => { const h = runs(p).trim(); return /[^\s.·,]/.test(h.replace(/<[^>]*>/g, '')) ? `<p>${h}</p>` : ''; };

/** Breytir .docx (ArrayBuffer) í HTML, eða skilar '' ef það tekst ekki */
export async function docxToHtml(buf: ArrayBuffer): Promise<string> {
  try {
    const xml = await unzipEntry(buf, 'word/document.xml');
    if (!xml) return '';
    const body = xml.match(/<w:body>([\s\S]*)<\/w:body>/)?.[1] ?? '';
    const out: string[] = [];
    // Töflur og málsgreinar í réttri röð; töflur innan taflna eru lesnar sem texti
    for (const m of body.matchAll(/<w:tbl>[\s\S]*?<\/w:tbl>|<w:p[ >][\s\S]*?<\/w:p>|<w:p\/>/g)) {
      const b = m[0];
      if (b.startsWith('<w:tbl>')) {
        const rows = (b.match(/<w:tr[ >][\s\S]*?<\/w:tr>/g) ?? []).map((tr) =>
          '<tr>' + (tr.match(/<w:tc>[\s\S]*?<\/w:tc>/g) ?? []).map((tc) => {
            const span = Number(tc.match(/<w:gridSpan w:val="(\d+)"/)?.[1] ?? 1);
            const cell = (tc.match(/<w:p[ >][\s\S]*?<\/w:p>/g) ?? []).map((p) => runs(p).trim()).filter(Boolean).join('<br>');
            return `<td${span > 1 ? ` colspan="${span}"` : ''}>${cell}</td>`;
          }).join('') + '</tr>');
        if (rows.length) out.push(`<table><tbody>${rows.join('')}</tbody></table>`);
      } else out.push(para(b));
    }
    return out.filter(Boolean).join('\n');
  } catch { return ''; }
}
