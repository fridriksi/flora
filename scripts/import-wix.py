#!/usr/bin/env python3
"""
Flytur efni gamla Wix-vefsins (floragardyrkjustod.is) í nýja vefinn.

Inntak:  scripts/wix-export/content.json  (síðugögn Wix, sótt 1. desember 2026)
         <myndamappa>                     (frumskrár mynda af static.wixstatic.com)
Úttak:   seed/flora.sql                   (síður, plöntur, fréttir, myndasöfn, stillingar, tilvísanir)
         <úttaksmappa>/wix/...            (myndir minnkaðar í mest 1600 px, tilbúnar fyrir R2)

Keyrsla: python3 scripts/import-wix.py <myndamappa> <úttaksmappa>
"""
import html
import json
import os
import re
import sys
import unicodedata
from html.parser import HTMLParser

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CONTENT = json.load(open(os.path.join(ROOT, 'scripts/wix-export/content.json'), encoding='utf8'))
SRC_MEDIA = sys.argv[1] if len(sys.argv) > 1 else None
OUT_MEDIA = sys.argv[2] if len(sys.argv) > 2 else None
MAX_EDGE = 1600

# ---------- Hjálparföll ----------

def q(v):
    """SQL-strengur"""
    if v is None:
        return 'NULL'
    if isinstance(v, (int, float)):
        return str(v)
    return "'" + str(v).replace("'", "''") + "'"


def slugify(s):
    s = s.lower().replace('ð', 'd').replace('þ', 'th').replace('æ', 'ae').replace('ö', 'o')
    s = unicodedata.normalize('NFKD', s).encode('ascii', 'ignore').decode()
    return re.sub(r'[^a-z0-9]+', '-', s).strip('-') or 'planta'


def clean_ws(s):
    s = s.replace('​', '').replace('\xa0', ' ')
    return re.sub(r'[ \t]+', ' ', s).strip()


used_media = {}


def media(uri):
    """Slóð myndar í nýja vefnum. Myndin er minnkuð og vistuð fyrir R2."""
    if not uri:
        return ''
    used_media[uri] = True
    name = uri.rsplit('.', 1)[0]
    ext = 'png' if uri.lower().endswith('.png') else 'jpg'
    return f'/media/wix/{name}.{ext}'


# Gömlu slóðirnar og hvert þær vísa núna
REDIRECTS = {
    'sumarblom': '/plontur/sumarblom',
    'fjolaeringar': '/plontur/fjolaeringar',
    'fjoelaeringar-1': '/plontur/fjolaeringar',
    'fjolaeringar2': '/plontur/fjolaeringar?steinhaed=1',
    'rosir': '/plontur/rosir',
    'grodursetning-og-umhirda': '/rad-og-umhirda/rosir',
    'pottablom': '/plontur/pottablom',
    'mat-ogkryddjurtir': '/plontur/kryddjurtir',
    'treogrunnar': '/plontur/tre-og-runnar',
    'lauffellandi': '/plontur/tre-og-runnar?flokkur=lauffellandi',
    'barrtreogsigraenir': '/plontur/tre-og-runnar?flokkur=barrtre',
    'avaxtatreogrunnar': '/plontur/tre-og-runnar?flokkur=avaxtatre',
    'klifurjurtir': '/plontur/tre-og-runnar?flokkur=klifurjurtir',
    'pottarogker': '/pottar-og-ker',
    'umokkur': '/um-floru',
    'tilbodogfrettir': '/frettir',
    'hafdu-samband': '/um-floru/hafa-samband',
}


def rewrite_link(href):
    m = re.match(r'https?://(?:www\.)?floragardyrkjustod\.is/?([^?#]*)', href)
    if m:
        return REDIRECTS.get(m.group(1).strip('/'), '/' + m.group(1).strip('/'))
    return href


class WixHtml(HTMLParser):
    """Breytir Wix-texta (span með stílum) í hreint HTML: p, h2, h3, strong, em, a, ul, li, br"""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.out = []
        self.stack = []

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        style = a.get('style') or ''
        if tag in ('p', 'li', 'ul', 'ol'):
            self.out.append(f'<{tag}>')
            self.stack.append(tag)
        elif tag in ('h1', 'h2', 'h3', 'h4', 'h5', 'h6'):
            self.out.append('<h2>')
            self.stack.append('h2')
        elif tag == 'a' and a.get('href'):
            href = rewrite_link(a['href'])
            ext = '' if href.startswith('/') else ' rel="noopener"'
            self.out.append(f'<a href="{html.escape(href)}"{ext}>')
            self.stack.append('a')
        elif tag == 'br':
            self.out.append('<br>')
        elif tag == 'span' and 'font-weight:bold' in style.replace(' ', ''):
            self.out.append('<strong>')
            self.stack.append('strong')
        elif tag == 'span' and 'font-style:italic' in style.replace(' ', ''):
            self.out.append('<em>')
            self.stack.append('em')
        else:
            self.stack.append(None)

    def handle_endtag(self, tag):
        if tag == 'br':
            return
        if not self.stack:
            return
        t = self.stack.pop()
        if t:
            self.out.append(f'</{t}>')

    def handle_data(self, data):
        self.out.append(html.escape(data.replace('​', ''), quote=False))


def clean_html(h):
    p = WixHtml()
    p.feed(h)
    s = ''.join(p.out)
    s = s.replace('\xa0', ' ')
    s = re.sub(r'<strong>\s*</strong>|<em>\s*</em>', '', s)
    s = re.sub(r'<(p|h2|li)>\s*(<br>\s*)*</\1>', '', s)
    s = re.sub(r'\s+', ' ', s)
    s = re.sub(r'\s*(</?(?:p|h2|ul|ol|li)>)\s*', r'\1', s)
    # Fyrirsögn sem er öll feitletruð: feitletrið er óþarft
    s = re.sub(r'<h2><strong>(.*?)</strong></h2>', r'<h2>\1</h2>', s)
    # Langar „fyrirsagnir“ voru bara stærri texti í Wix
    s = re.sub(r'<h2>([^<]{70,})</h2>', r'<p>\1</p>', s)
    s = re.sub(r'<h2>(Verið velkomin[^<]*)</h2>', r'<p>\1</p>', s)
    s = re.sub(r'<p>(<br>\s*)+', '<p>', s)
    # Fyrirsagnir í hástöfum verða að venjulegum fyrirsögnum
    s = re.sub(r'<h2>([^<]+)</h2>', lambda m: '<h2>' + (m.group(1).strip().capitalize() if m.group(1).isupper() else m.group(1).strip()) + '</h2>', s)
    return s.strip()


def text(h):
    return clean_ws(html.unescape(re.sub(r'<[^>]+>', ' ', h)))


def blocks(page, kind=None):
    return [b for b in CONTENT[page]['blocks'] if kind is None or b['t'] == kind]


SKIP_TEXT = re.compile(r'^(Listi yfir|Til baka|ATH\. Listinn er í vinnslu|Success! Message received|Fylgdu okkur|FYLGSTU MEÐ)', re.I)


def page_html(page, skip=SKIP_TEXT, limit_len=None):
    parts = []
    for b in blocks(page, 'html'):
        t = text(b['html'])
        if not t or skip.match(t) or (limit_len and len(t) > limit_len):
            continue
        parts.append(clean_html(b['html']))
    return ''.join(parts)


def gallery_html(items, cls='gallery'):
    links = []
    for it in items:
        src = media(it['uri'])
        cap = html.escape(nice_caption(it.get('title', '')))
        links.append(f'<a href="{src}" data-caption="{cap}"><img src="{src}" alt="{cap}" loading="lazy"></a>')
    return f'<div class="{cls}" data-gallery>' + ''.join(links) + '</div>'


def nice_caption(t):
    """Skráarheiti mynda (t.d. „65029613_2825…“ eða „rose-3431316_1280“) eru ekki myndatextar"""
    if not t or re.search(r'\d{4,}|^thumb|^Screen Shot|^Capture|_\d+$|\.', t):
        return ''
    return t


def dedupe(items):
    seen, out = set(), []
    for it in items:
        if it['uri'] and it['uri'] not in seen:
            seen.add(it['uri'])
            out.append(it)
    return out


# ---------- Plöntur ----------

plants = {}  # slug -> dict


def add_plant(name, category, **kw):
    name = clean_ws(name)
    if not name:
        return None
    key = slugify(name)
    # Sama nafn í tveimur flokkum (t.d. bergflétta sem pottablóm og klifurjurt) fær sína færslu í hvorum
    if key in plants and plants[key]['category'] != category:
        key = slugify(name + '-' + category)
    p = plants.get(key)
    if not p:
        p = dict(slug=key, name=name, latin='', category=category, rock='', image='', description='', height='', light='',
                 hardiness='', bloom='', conditions='', uses='', in_stock='', price='')
        plants[key] = p
    for k, v in kw.items():
        if v and not p.get(k):
            p[k] = v
    return p


def find_plant(name):
    key = slugify(name)
    if key in plants:
        return plants[key]
    for p in plants.values():
        if slugify(p['name']).startswith(key):
            return p
    return None


def light_of(s):
    s = s.lower()
    if 'hálfskugg' in s and 'sól' in s:
        return 'halfskuggi'
    if 'skugg' in s:
        return 'skuggi'
    if 'sól' in s:
        return 'sol'
    return ''


def hardiness_of(s):
    s = s.lower()
    if 'mjög harðger' in s:
        return 'mjog'
    if 'þolir ekki að frjósa' in s or 'innanhúss' in s or 'viðkvæm' in s:
        return 'inni'
    if 'harðger' in s:
        return 'hardgerd'
    if 'skjól' in s:
        return 'skjol'
    return ''


def parse_desc(desc):
    """„Lýsing: … Hæð: … Aðstæður: … Annað: …“ → reitir"""
    d = desc.replace('\xa0', ' ')
    labels = ['Latneskt heiti', 'Lýsing', 'Hæð', 'Aðstæður', 'Annað']
    pat = re.compile(r'(' + '|'.join(labels) + r')\s*:', re.I)
    parts, pos, cur = {}, 0, None
    for m in pat.finditer(d):
        if cur:
            parts[cur] = d[pos:m.start()]
        cur, pos = m.group(1).capitalize(), m.end()
    if cur:
        parts[cur] = d[pos:]
    parts = {k: clean_ws(re.sub(r'\s*\n\s*', ' ', v)) for k, v in parts.items()}
    out = {}
    lys = parts.get('Lýsing', '')
    ann = parts.get('Annað', '')
    out['description'] = ''.join(f'<p>{html.escape(x, quote=False)}</p>' for x in (lys, ann) if x)
    h = re.sub(r'^Hæð\s*', '', parts.get('Hæð', ''), flags=re.I).rstrip('.').strip()
    out['height'] = re.sub(r'\bcm\b', 'sm', h).replace('..', '.')
    cond = parts.get('Aðstæður', '')
    uses = []
    keep = []
    for sent in re.split(r'(?<=\.)\s+', cond):
        if re.match(r'(Hentar|Notuð í|Notað í)', sent):
            uses.append(re.sub(r'^(Hentar (best |vel )?(í |sem )?|Notuð í |Notað í )', '', sent).rstrip('.'))
        elif sent:
            keep.append(sent)
    out['conditions'] = ' '.join(keep)
    out['uses'] = '; '.join(u[:1].upper() + u[1:] for u in uses if u)
    out['light'] = light_of(cond)
    out['hardiness'] = hardiness_of(cond + ' ' + lys)
    first = re.split(r'(?<=\.)\s+', lys)[0] if lys else ''
    if re.search(r'blóm|júní|júlí|ágúst|maí|september', first, re.I):
        out['bloom'] = first.rstrip('.')
    out['latin'] = parts.get('Latneskt heiti', '')
    return out


CAT_BY_PAGE = {'rosir': 'rosir', 'sumarblom': 'sumarblom', 'mat-ogkryddjurtir': 'kryddjurtir'}
for page, cat in CAT_BY_PAGE.items():
    g = [b for b in blocks(page, 'gallery') if b['kind'] == 'MatrixGallery'][0]
    for it in g['items']:
        name = it['title'].replace('.perlan', ' perlan').replace('Blákragafifill', 'Blákragafífill').replace('Koriander', 'Kóríander').replace('Lavander', 'Lavender').replace('Rósmarin', 'Rósmarín')
        fields = parse_desc(it.get('desc', ''))
        add_plant(name, cat, image=media(it['uri']), **fields)

# Innsláttarvillur í latneskum heitum á gamla vefnum
LATIN_FIX = {'Dorothenanthus bellidiformis': 'Dorotheanthus bellidiformis', 'Dorothenanthus bellidiformi': 'Dorotheanthus bellidiformis',
             'Argyanthemum frutescens': 'Argyranthemum frutescens'}
for p in plants.values():
    p['latin'] = LATIN_FIX.get(p['latin'], p['latin'])

# Rósir: tegund rósar í lýsingu (klasarós, eðalrós …)
for p in plants.values():
    if p['category'] == 'rosir' and not p['hardiness']:
        p['hardiness'] = hardiness_of(p['conditions'])

# Listar: nöfn í hástöfum með bandstrikum á milli
MODS = {'GUL', 'GULUR', 'HVÍT', 'HVÍTT', 'BLAND', 'BLEIKUR', 'SVARTUR', 'HÁLFFYLLT', 'DÖKKBLAÐA', 'VARIEGATA', 'HYBRIDAE', 'ORANGE',
        'FAGRIHVAMMUR', 'LÁGVAXINN', 'STÓR', 'MINNI', 'FÍNN', 'GRÓFUR', 'STÆRRI', 'RED', 'ROBUSTA', 'LYRATA', 'ROSEOPICTA', 'RUBSCENS',
        'HENGI', 'POLYBOTRYA', 'ZAMIFOLIA', 'BLÖÐ', 'UMBELLATA', 'POTTI', 'HRING', 'SORTIR', 'LITIR', 'VERA', 'ARMENA', 'GANGANDI',
        'PENINGABLÓM', 'MAJUS', 'MANICATA', 'TVÍLITT'}
# Augljósar innsláttarvillur í gömlu listunum
FIXES = {"'ROZANNE": "'Rozanne'", 'L EIFSAUGA': 'LEIFSAUGA', 'SKÓGARSÓLY': 'SKÓGARSÓLEY', 'LÚPINA(': 'LÚPÍNA (', 'ARMANIUBLÁGRESI': 'ARMENÍUBLÁGRESI',
         'GUNERA': 'GUNNERA', 'FELLALYKIL ': 'FELLALYKILL ', 'KLAPPAHROÐRI': 'KLAPPARHNOÐRI', 'CORDILYNE': 'CORDYLINE',
         'SANSIVERIA': 'SANSEVIERIA', 'INDJÁNAFJÖÐUR': 'INDÍÁNAFJÖÐUR', 'ecpress': 'express', 'Genko Craige': 'Ginko Craig'}


def split_names(raw):
    raw = raw.replace('​', ' ').replace('\xa0', ' ').replace('´', "'")
    for a, b in FIXES.items():
        raw = raw.replace(a, b)
    names = []
    for chunk in re.split(r'\s+-+\s*|\s*-+\s+|\n+', raw):
        chunk = clean_ws(chunk).strip(' -')
        if not chunk:
            continue
        # Línuskil í Wix týndu bandstrikum: „ALPADROTTNING ALPAFÍFILL“ eru tvö nöfn
        toks = chunk.split(' ')
        cur = []
        inq = False
        depth = 0
        for t in toks:
            starts_new = (cur and not inq and depth == 0 and t.isupper() and len(t) >= 6 and t.strip('.,') not in MODS
                          and not t.startswith(('(', '/')) and not cur[-1].endswith('/') and cur[-1] not in ('Í', 'Á'))
            if starts_new:
                names.append(' '.join(cur))
                cur = []
            cur.append(t)
            if t.count("'") % 2:
                inq = not inq
            depth += t.count('(') - t.count(')')
        if cur:
            names.append(' '.join(cur))
    return [n for n in names if len(n) > 2]


def nice_name(n):
    out, inq = [], False
    for part in re.split(r"('[^']*')", n):
        if part.startswith("'"):
            out.append(part)
        else:
            out.append(part.lower())
    s = ''.join(out).strip()
    s = re.sub(r'\s+', ' ', s).replace(' cm', ' sm').replace('cm.', 'sm')
    return s[:1].upper() + s[1:]


def list_text(page, min_len=400):
    for b in blocks(page, 'html'):
        t = html.unescape(re.sub(r'<[^>]+>', '\n', b['html']))
        if len(t) > min_len:
            return t
    return ''


for n in split_names(list_text('fjoelaeringar-1')):
    add_plant(nice_name(n), 'fjolaeringar')

rock_raw = list_text('fjolaeringar2', 200)
for n in re.split(r',|\n', rock_raw):
    n = clean_ws(n)
    if not n or len(n) < 3:
        continue
    n = n.replace('Damatíublágresi', 'Dalmatíublágresi')
    p = find_plant(n) or add_plant(n, 'fjolaeringar')
    p['rock'] = '1'

pt = list_text('pottablom', 300)
pt = pt[pt.find('ALOCASIA'):] if 'ALOCASIA' in pt else pt
for n in split_names(pt):
    add_plant(nice_name(n).replace(' /', '/').replace('Kínverkst', 'Kínverskt'), 'pottablom', light='', hardiness='inni')

# Myndir með heitum í skráarnafni (t.d. „acer.pseudoplatanus.gardahlynur_4“): handvirk pörun við íslensk og latnesk heiti
TREES = [
    # (lykill í skráarnafni, nafn, latneskt heiti, flokkur)
    ('acer.pseudoplatanus.gardahlynur', 'Garðahlynur', 'Acer pseudoplatanus', 'lauffellandi'),
    ('acer.platanoides.royal.red', "Broddhlynur 'Royal Red'", "Acer platanoides 'Royal Red'", 'lauffellandi'),
    ('gardakvistill', 'Garðakvistill', 'Spiraea', 'lauffellandi'),
    ('salix.artica.fjallavidir', 'Fjallavíðir', 'Salix arctica', 'lauffellandi'),
    ('fagursyrena.elinor', "Fagursýrena 'Elinor'", "Syringa × prestoniae 'Elinor'", 'lauffellandi'),
    ('sorbus.commixta.fjallareynir', 'Fjallareynir', 'Sorbus commixta', 'lauffellandi'),
    ('rosareynir', 'Rósareynir', 'Sorbus rosea', 'lauffellandi'),
    ('cytisus.x.beanii.osiris.geislasopur', "Geislasópur 'Osiris'", "Cytisus × beanii 'Osiris'", 'lauffellandi'),
    ('cytisus.andreanus.gullsopur', "Gullsópur 'Andreanus'", "Cytisus scoparius 'Andreanus'", 'lauffellandi'),
    ('prunus.padus.colorata.blodheggur', 'Blóðheggur', "Prunus padus 'Colorata'", 'lauffellandi'),
    ('svartsopur', 'Svartsópur', 'Cytisus nigricans', 'lauffellandi'),
    ('gljasyrena.villa.nova', "Gljásýrena 'Villa Nova'", 'Syringa josikaea', 'lauffellandi'),
    ('heggur', 'Heggur', 'Prunus padus', 'lauffellandi'),
    ('populus.trichocarpa.keisari.alaskaosp', "Alaskaösp 'Keisari'", "Populus trichocarpa 'Keisari'", 'lauffellandi'),
    ('spiraea.birkikvistur', 'Birkikvistur', 'Spiraea betulifolia', 'lauffellandi'),
    ('fagus.sylvatica.beyki', 'Beyki', 'Fagus sylvatica', 'lauffellandi'),
    ('bersarunni', 'Bersarunni', 'Viburnum edule', 'lauffellandi'),
    ('prunus.nipponica.brilliant.rosakirsi', "Rósakirsi 'Brilliant'", "Prunus nipponica 'Brilliant'", 'lauffellandi'),
    ('caragana.arborescens.pendula.hengikergi', 'Hengikergi', "Caragana arborescens 'Pendula'", 'lauffellandi'),
    ('Chamaecyparis.Sungold', "Ertusýprus 'Sungold'", "Chamaecyparis pisifera 'Sungold'", 'barrtre'),
    ('ilex.x.meserveae.blue.princess', "Kristþyrnir 'Blue Princess'", "Ilex × meserveae 'Blue Princess'", 'barrtre'),
    ('ilex.meservae.blue.prince.kristtyrnir', "Kristþyrnir 'Blue Prince'", "Ilex × meserveae 'Blue Prince'", 'barrtre'),
    ('vetrarbroddur', 'Vetrarbroddur', '', 'barrtre'),
    ('juniperus.squamata.blue.carpet', "Himalajaeinir 'Blue Carpet'", "Juniperus squamata 'Blue Carpet'", 'barrtre'),
    ('cotoneaster.dammeri.skogholm', "Mispill 'Skogholm'", "Cotoneaster × suecicus 'Skogholm'", 'barrtre'),
    ('abies.lasiocarpa.fjallathinur', 'Fjallaþinur', 'Abies lasiocarpa', 'barrtre'),
    ('kumquat.citrus.fortunella.margarita', 'Kumquat', 'Citrus japonica', 'avaxtatre'),
    ('eplatre.fjolskyldu', 'Fjölskyldueplatré', 'Malus domestica', 'avaxtatre'),
    ('hvit.rifsber', 'Hvít rifsber', 'Ribes rubrum', 'avaxtatre'),
    ('ferskjur', 'Ferskjutré', 'Prunus persica', 'avaxtatre'),
    ('kattafletta.anna', "Kattaflétta 'Anna'", 'Actinidia kolomikta', 'klifurjurtir'),
    ('clematis', 'Bergsóley', 'Clematis', 'klifurjurtir'),
    ('bergfletta', 'Bergflétta', 'Hedera helix', 'klifurjurtir'),
    # Fjölæringar: mynd og latneskt heiti bætast við plöntu úr listanum
    ('Rhodiola.rosea.burnirot', 'Burnirót', 'Rhodiola rosea', 'fjolaeringar'),
    ('sempervium.huslaukur', 'Húslaukur', 'Sempervivum', 'fjolaeringar'),
    ('sedum.hybridum.klettahnodri', 'Klettahnoðri', 'Sedum hybridum', 'fjolaeringar'),
    ('sedum.aizoon.gullhnodri', 'Gullhnoðri', 'Sedum aizoon', 'fjolaeringar'),
    ('Potentilla.thurberi.dreyramura', 'Dreyrarmura', 'Potentilla thurberi', 'fjolaeringar'),
    ('paeonia.lactiflora.silkibondaros', 'Silkibóndarós (ýmsir litir)', 'Paeonia lactiflora', 'fjolaeringar'),
    ('Linaria_alpina.alfamunnur', 'Álfamunnur', 'Linaria alpina', 'fjolaeringar'),
    ('inula.orientalis.hlidarsunna', 'Hlíðarsunna', 'Inula orientalis', 'fjolaeringar'),
    ('Eryngium.alpinum.alpatyrnir', 'Alpaþyrnir', 'Eryngium alpinum', 'fjolaeringar'),
    ('erigeron.aurantiacus.gullkobbi', 'Gullkobbi', 'Erigeron aurantiacus', 'fjolaeringar'),
    ('corydalis.lutera.hanaspori', 'Hanaspori', 'Corydalis lutea', 'fjolaeringar'),
    ('campanula.hofudklukka', 'Höfuðklukka', 'Campanula glomerata', 'fjolaeringar'),
    ('armeria.maritama.geldingahnappur', 'Geldingahnappur', 'Armeria maritima', 'fjolaeringar'),
    # Pottablóm: myndir úr myndasafni síðunnar paraðar við listann
    ('red-kiss-rex-begonia', 'Begónía rex', 'Begonia rex', 'pottablom'),
    ('tree-of-jade', 'Crassula', 'Crassula ovata', 'pottablom'),
    ('weeping-fig', 'Ficus', 'Ficus benjamina', 'pottablom'),
    ('pg-cordyline-compacta', 'Cordilyne', 'Cordyline', 'pottablom'),
    ('pilea-3852265', 'Pilea', 'Pilea', 'pottablom'),
    ('pranagogreen-Philodendron-Red', 'Philodendron red', 'Philodendron', 'pottablom'),
    ('Calathea_roseopicta', 'Calathea roseopicta', 'Calathea roseopicta', 'pottablom'),
    ('one-dracaena-compacta', 'Compacta minni', "Dracaena fragrans 'Compacta'", 'pottablom'),
    ('peperomia-flower', 'Peperomia', 'Peperomia', 'pottablom'),
    ('coleus-leaves', 'Coleus (kólus)', 'Coleus', 'pottablom'),
    ('anthurium', 'Flamingó', 'Anthurium', 'pottablom'),
    ('vera-1520694', 'Aloe vera stór', 'Aloe vera', 'pottablom'),
]

all_items = [it for page in CONTENT for b in blocks(page, 'gallery') for it in b['items']]
for key, name, latin, cat in TREES:
    it = next((i for i in all_items if i['title'].lower().startswith(key.lower())), None)
    if not it:
        print('Mynd fannst ekki:', key, file=sys.stderr)
        continue
    p = find_plant(name)
    if p and p['category'] == cat:
        if not p['image']:
            p['image'] = media(it['uri'])
        if latin and not p['latin']:
            p['latin'] = latin
    else:
        add_plant(name, cat, latin=latin, image=media(it['uri']), hardiness='inni' if cat == 'pottablom' else '')

# Bóndarós (Paeonia) er ættkvíslin; myndin af silkibóndarós (P. lactiflora) fer á þá plöntu
if 'bondaros' in plants:
    plants['bondaros']['latin'] = 'Paeonia'

# ---------- Síður ----------

pages = []


def add_page(pid, parent, slug, title, body, module='', sort=0, in_menu=1):
    path = (next(p['path'] for p in pages if p['id'] == parent) + '/' + slug) if parent else slug
    pages.append(dict(id=pid, parent_id=parent, slug=slug, path=path, title=title, body=body, module=module, sort=sort, in_menu=in_menu))


home_intro = next(text(b['html']) for b in blocks('home', 'html') if 'fjölbreytt úrval' in text(b['html']))

add_page(1, None, 'plontur', 'Plöntur',
         f'<p>{html.escape(home_intro, quote=False)}</p><p>Hér er plöntuskráin okkar. Leitaðu eftir heiti eða síaðu eftir flokki og birtu. Starfsfólkið okkar aðstoðar þig gjarnan við að velja réttu plönturnar.</p>',
         'plants', 10)
add_page(2, 1, 'sumarblom', 'Sumarblóm', page_html('sumarblom'), 'plants', 10)
add_page(3, 1, 'fjolaeringar', 'Fjölæringar', page_html('fjolaeringar'), 'plants', 20)
add_page(4, 1, 'rosir', 'Rósir', page_html('rosir') + '<p>Sjá líka <a href="/rad-og-umhirda/rosir">gróðursetningu og klippingu rósa</a>.</p>', 'plants', 30)
add_page(5, 1, 'tre-og-runnar', 'Tré og runnar',
         page_html('treogrunnar', re.compile(SKIP_TEXT.pattern + r'|^(Lauffellandi tré|Barrtré og|Ávaxtatré og|Klifurjurtir$|VARA VIKUNNAR|Dýrindis dvergtómata)', re.I)).replace('velja velja', 'velja')
         + '<p>Trén og runnarnir skiptast í lauffellandi tré og runna, barrtré og sígræna runna, ávaxtatré og berjarunna og klifurjurtir. Veldu flokk í síunni hér fyrir neðan.</p>',
         'plants', 40)
add_page(6, 1, 'kryddjurtir', 'Mat- og kryddjurtir', page_html('mat-ogkryddjurtir'), 'plants', 50)
add_page(7, 1, 'pottablom', 'Pottablóm', page_html('pottablom', re.compile(SKIP_TEXT.pattern + r'|^(POTTAPLÖNTUR Á 990|Skálinn er fullur|Athugið að við getum ekki)', re.I), limit_len=600), 'plants', 60)

pk = [b for b in blocks('pottarogker', 'gallery')][0]
add_page(8, None, 'pottar-og-ker', 'Pottar og ker', page_html('pottarogker') + gallery_html(dedupe(pk['items'])), '', 20)

add_page(9, None, 'frettir', 'Fréttir og tilboð', '', 'news', 30)
add_page(10, 9, 'myndir', 'Myndir', '', 'albums', 10)

rose_imgs = [b for b in blocks('grodursetning-og-umhirda', 'image')]
rose_body = page_html('grodursetning-og-umhirda')
rose_fig = ''.join(f'<figure class="inline-img"><img src="{media(b["uris"][0])}" alt="" loading="lazy"></figure>' for b in rose_imgs[:1])
add_page(11, None, 'rad-og-umhirda', 'Ráð og umhirða', '<p>Fróðleikur frá garðyrkjufræðingum Flóru um gróðursetningu og umhirðu.</p>', 'subpages', 40)
add_page(12, 11, 'rosir', 'Rósir: gróðursetning og klipping', rose_fig + rose_body, '', 10)

# Um okkur: texti og myndir í sömu röð og á gamla vefnum. Myndatextarnir voru á myndunum sjálfum í Wix.
ABOUT_CAPTIONS = {
    'e54f51_2f1f937b96a047f5be4422736d8511f8~mv2.png': 'Fyrsta gróðurhúsið, reist árið 1953',
    'e54f51_9b94d4204e7b4ac28d303ecc44028d56~mv2.png': 'Gróðurhús nr. 2, tómatahúsið',
    'e54f51_7f3578001a554200b5b920fc2fcdb115~mv2.jpg': 'Útisvæðið 1985',
    'e54f51_6665a847b2814303b05b583561a88296~mv2.jpg': 'Skálinn í byggingu 1986',
}
about = []
for b in blocks('umokkur'):
    if b['t'] == 'html':
        t = text(b['html'])
        if t and not t.startswith('INNLIT Í FLÓRU'):
            about.append(clean_html(b['html']))
    elif b['t'] == 'image':
        cap = ABOUT_CAPTIONS.get(b['uris'][0], '')
        about.append(f'<figure class="inline-img"><img src="{media(b["uris"][0])}" alt="{cap}" loading="lazy">' + (f'<figcaption>{cap}</figcaption>' if cap else '') + '</figure>')
about_html = ''.join(about)
add_page(14, None, 'um-floru', 'Um Flóru', about_html, '', 50)

# Heimilisfang, sími, opnunartími, samfélagsmiðlar og kort koma úr stillingum (einingin „contact“)
add_page(15, 14, 'hafa-samband', 'Hafa samband', '<p>Við viljum heyra þínar hugmyndir. Sendu okkur línu og við svörum eins fljótt og við getum.</p>', 'contact', 10)
add_page(16, None, 'english', 'English',
         '<h2>Flóra garden centre</h2><p>Flóra is a family-run garden centre and nursery in Hveragerði, South Iceland, with roots going back to 1953. '
         'We grow and sell bedding plants, perennials, roses, trees and shrubs, herbs and house plants, as well as pots, soil and fertiliser.</p>'
         '<h2>Visit us</h2><p>Heiðmörk 38, 810 Hveragerði, Iceland<br>Phone: +354 483 4800<br>Email: flora@floragardyrkjustod.is</p>'
         '<p>Opening hours are shown at the top of every page.</p>', '', 90, 0)

# ---------- Fréttir og myndasöfn ----------

news = []
albums = []


def add_album(aid, slug, title, date, items, description=''):
    items = dedupe(items)
    albums.append(dict(id=aid, slug=slug, title=title, date=date, description=description, cover=media(items[0]['uri']) if items else '',
                       photos=[(media(i['uri']), nice_caption(i.get('title', ''))) for i in items]))


home_g = [b for b in blocks('home', 'gallery')]
add_album(1, 'gardyrkjustodin', 'Garðyrkjustöðin', '2025-04-15', [i for b in home_g for i in b['items'] if not i['title'].startswith('petroselinum')],
          '<p>Myndir úr gróðurskálanum, af útisvæðinu og úr ræktuninni í Flóru.</p>')
pm = [b for b in blocks('pottablom', 'gallery') if b['kind'] == 'Masonry'][0]
add_album(2, 'grodurskalinn-2019', 'Gróðurskálinn sumarið 2019', '2019-06-22', pm['items'])
add_album(3, 'pottar-fra-bergs-potter', 'Pottar frá Bergs Potter', '2019-07-01', pk['items'])
tg = [b for b in blocks('tilbodogfrettir', 'gallery')][0]
add_album(4, 'vor-2020', 'Vorið 2020', '2020-04-01', tg['items'])
tom = [b for b in blocks('treogrunnar', 'gallery') if b['kind'] == 'Masonry'][0]

tilbod = [b for b in blocks('tilbodogfrettir', 'html')]
news.append(dict(slug='heimsending-a-blomum', title='Heimsending á blómum', kind='frett', date='2020-04-01 10:00:00',
                 excerpt='Við bjóðum upp á heimsendingu á öllum okkar vörum í samstarfi við Blómamarkaðinn.',
                 body=''.join(clean_html(b['html']) for b in tilbod if 'Blómamarkað' in text(b['html'])),
                 image=media(tg['items'][0]['uri']), album_id=4))
news.append(dict(slug='pottaplontur-a-990-kr', title='Pottaplöntur á 990 kr.', kind='grein', date='2019-06-22 10:00:00',
                 excerpt='Skálinn er fullur af nýjum pottaplöntum á 990 kr.',
                 body='<p>Skálinn er fullur af nýjum pottaplöntum á 990 kr. Velkomin í Flóru alla daga milli kl. 10 og 18.</p><p>Sjá <a href="/plontur/pottablom">pottablómin okkar</a>.</p>',
                 image=media(pm['items'][0]['uri']), album_id=2))
news.append(dict(slug='dvergtomataplontur', title='Dýrindis dvergtómataplöntur', kind='grein', date='2019-07-06 10:00:00',
                 excerpt='Dvergtómataplöntur í miklu úrvali sem gefa ríkulega uppskeru.',
                 body='<p>Dýrindis dvergtómataplöntur í miklu úrvali! Þær gefa ríkulega uppskeru.</p>' + gallery_html(tom['items']),
                 image=media(tom['items'][0]['uri']), album_id=None))
news.append(dict(slug='vetrarlokun-2026', title='Vetrarlokun frá 6. október', kind='frett', date='2026-10-05 10:00:00',
                 excerpt='Frá og með 6. október er vetrarlokun í Flóru.',
                 body='<p>Frá og með 6. október er vetrarlokun í Flóru. Takk fyrir sumarið!</p>',
                 image=media(home_g[0]['items'][3]['uri']), album_id=None))

# ---------- Stillingar ----------

hero_img = media('e54f51_4978c1912de947d9b5639c5d15c1b2da~mv2_d_4032_2268_s_2.jpg')
visit_img = media(next(b['uris'][0] for b in blocks('umokkur', 'image')))
settings = {
    'hero_title': 'Velkomin í Flóru',
    'hero_text': home_intro.replace(' Velkomin í Flóru.', ''),
    'hero_image': hero_img,
    'hero_link': '/plontur',
    'hero_button': 'Skoða plöntuskrána',
    'visit_image': visit_img,
    'opening_hours_short': 'Vetrarlokun frá 6. október',
    'opening_hours': 'Sumar | Alla daga kl. 10–18\nVetur | Vetrarlokun frá 6. október',
    'contact_address': 'Heiðmörk 38, 810 Hveragerði',
    'contact_phone': '483 4800',
    'contact_email': 'flora@floragardyrkjustod.is',
    'social_facebook': 'https://www.facebook.com/floragardyrkjustod',
    'social_instagram': 'https://www.instagram.com/floragardyrkjustod/',
}

# ---------- SQL ----------

L = ['-- Efni flutt af gamla Wix-vefnum floragardyrkjustod.is (sótt 1. desember 2026) með scripts/import-wix.py',
     'DELETE FROM photos; DELETE FROM albums; DELETE FROM news; DELETE FROM plants; DELETE FROM practices; DELETE FROM results; DELETE FROM events;',
     'DELETE FROM pages; DELETE FROM clubs; DELETE FROM sponsors; DELETE FROM committees; DELETE FROM documents; DELETE FROM settings; DELETE FROM redirects;',
     "DELETE FROM media WHERE key LIKE 'wix/%';"]
for p in pages:
    L.append(f"INSERT INTO pages (id,parent_id,slug,path,title,body,module,sort,in_menu) VALUES ({p['id']},{q(p['parent_id'])},{q(p['slug'])},{q(p['path'])},{q(p['title'])},{q(p['body'])},{q(p['module'])},{p['sort']},{p['in_menu']});")
cols = ['slug', 'name', 'latin', 'category', 'rock', 'image', 'description', 'height', 'light', 'hardiness', 'bloom', 'conditions', 'uses', 'in_stock', 'price']
for p in sorted(plants.values(), key=lambda x: (x['category'], x['name'])):
    L.append(f"INSERT INTO plants ({','.join(cols)}) VALUES ({','.join(q(p[c]) for c in cols)});")
for a in albums:
    L.append(f"INSERT INTO albums (id,slug,title,date,description,cover) VALUES ({a['id']},{q(a['slug'])},{q(a['title'])},{q(a['date'])},{q(a['description'])},{q(a['cover'])});")
    for i, (src, cap) in enumerate(a['photos']):
        L.append(f"INSERT INTO photos (album_id,src,caption,sort) VALUES ({a['id']},{q(src)},{q(cap)},{i});")
for n in news:
    L.append(f"INSERT INTO news (slug,title,excerpt,body,image,kind,status,published_at,album_id) VALUES ({q(n['slug'])},{q(n['title'])},{q(n['excerpt'])},{q(n['body'])},{q(n['image'])},{q(n['kind'])},'published',{q(n['date'])},{q(n['album_id'])});")
for k, v in settings.items():
    L.append(f"INSERT INTO settings (key,value) VALUES ({q(k)},{q(v)});")
for old, new in REDIRECTS.items():
    L.append(f"INSERT INTO redirects (old_key,new_path) VALUES ({q('path:' + old)},{q(new)});")

# ---------- Myndir ----------

if SRC_MEDIA and OUT_MEDIA:
    from PIL import Image
    os.makedirs(os.path.join(OUT_MEDIA, 'wix'), exist_ok=True)
    for uri in sorted(used_media):
        src = os.path.join(SRC_MEDIA, uri)
        name = media(uri)[len('/media/'):]
        dst = os.path.join(OUT_MEDIA, name)
        if not os.path.exists(dst):
            im = Image.open(src)
            im.thumbnail((MAX_EDGE, MAX_EDGE))
            if name.endswith('.png'):
                im.save(dst, optimize=True)
            else:
                im.convert('RGB').save(dst, quality=82, optimize=True, progressive=True)
        size = os.path.getsize(dst)
        ctype = 'image/png' if name.endswith('.png') else 'image/jpeg'
        L.append(f"INSERT INTO media (key,filename,content_type,size) VALUES ({q(name)},{q(uri)},{q(ctype)},{size});")

open(os.path.join(ROOT, 'seed/flora.sql'), 'w', encoding='utf8').write('\n'.join(L) + '\n')
by_cat = {}
for p in plants.values():
    by_cat[p['category']] = by_cat.get(p['category'], 0) + 1
print(f"{len(pages)} síður, {len(plants)} plöntur {by_cat}, {sum(1 for p in plants.values() if p['image'])} með mynd, "
      f"{len(news)} fréttir, {len(albums)} myndasöfn, {len(used_media)} myndir")
