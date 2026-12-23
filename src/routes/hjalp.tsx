import { phoneList } from '../views/site';
// Hjálp og leiðbeiningar í vefumsjón (/stjorn/hjalp): leitanlegar leiðbeiningar um allt sem hægt er að gera.
// Hver notandi sér aðeins það sem á við hann (stjórnandi eða ritstjóri) og aðeins viðbætur sem eru virkar (master-síðan).
// Heiti reita og hnappa eru skrifuð nákvæmlega eins og í vefumsjóninni; uppfærðu hér ef þau breytast.
import type { Context, Hono } from 'hono';
import type { Child } from 'hono/jsx';
import { type AppEnv, type User, getSetting } from '../lib';
import { FEATURES, featureFlags, type Flags } from '../features';
import { Icon, type IconName } from '../views/icons';

const isStaff = (u: User) => u.role === 'admin' || u.role === 'editor';
type PageFn = (c: Context<AppEnv>, title: string, active: string, body: Child, opts?: { error?: string; status?: number }) => Promise<Response>;

/** Upplýsingar sem greinarnar nota við birtingu */
type Ctx = { phone: string; email: string; staffDomain: string };

/** staff = stjórnandi og ritstjóri, all = allir innskráðir. 'club' er úr eldri grunni og er ekki notað hjá Flóru. */
type Who = 'staff' | 'club' | 'all';
type Article = {
  id: string; title: string; summary: string; who: Who; adminOnly?: boolean;
  /** Viðbót (src/features.ts) sem þarf að vera virk til að greinin sjáist */
  feature?: string;
  keywords?: string;
  /** Hnappur neðst í greininni; clubLabel er úr eldri grunni og er ekki notað hjá Flóru */
  open?: { href: string; label: string; clubLabel?: string }; body: (x: Ctx) => Child;
};
type Group = { id: string; title: string; intro?: string; articles: Article[] };

const B = ({ children }: { children?: Child }) => <strong class="ui">{children}</strong>;
const Tip = ({ children }: { children?: Child }) => <div class="help-tip">{children}</div>;
const Warn = ({ children }: { children?: Child }) => <div class="help-warn">{children}</div>;
const Contact = ({ x }: { x: Ctx }) => <>{x.phone && <>í síma {phoneList(x.phone).map((p) => <a href={'tel:' + p.tel}>{p.text}</a>)} eða </>}á <a href={`mailto:${x.email.toLowerCase()}`}>{x.email.toLowerCase()}</a></>;

const GROUPS: Group[] = [
  {
    id: 'byrja', title: 'Að byrja', intro: 'Innskráning, valmyndin, leitin og hvernig vistun og birting virka.',
    articles: [
      {
        id: 'innskraning', title: 'Skrá sig inn og út', summary: 'Lykilorð eða Google, gleymt lykilorð og útskráning.', who: 'all',
        keywords: 'login innskráning lykilorð gleymt gleymdirðu nýtt tengill tölvupóstur útskrá skrá út google gmail boð læst',
        body: (x) => <>
          <ol>
            <li>Farðu á <a href="/stjorn/innskraning">innskráningarsíðuna</a> (slóðin er floragardyrkjustod.is/stjorn).</li>
            <li>Skrifaðu <B>Netfang</B> og <B>Lykilorð</B> og smelltu á <B>Skrá inn</B>.</li>
            <li>Eða smelltu á <B>Skrá inn með Google</B>. Netfang Google-reikningsins verður að vera það sama og er skráð á þig.</li>
          </ol>
          <p><B>Gleymdirðu lykilorðinu?</B> Smelltu á tengilinn undir lykilorðsreitnum, skrifaðu netfangið og smelltu á <B>Senda tengil</B>. Opnaðu póstinn „Nýtt lykilorð á vef Flóru“ og smelltu á tengilinn. Hann gildir í 60 mínútur og aðeins einu sinni. Veldu nýtt lykilorð (minnst 10 stafir), endurtaktu það og smelltu á <B>Vista og skrá inn</B>. Sama leið gildir ef þú hefur aldrei sett lykilorð.</p>
          <p>Stjórnandi stofnar nýja notendur og setur lykilorð, eða sendir boð í tölvupósti. Boðið gildir í 7 daga. Innskráning gildir í 30 daga. Til að skrá þig út smellir þú á nafnið þitt efst til hægri og velur <B>Skrá út</B>. Þar er líka <B>Lykilorð</B>, þar sem þú breytir lykilorðinu þínu.</p>
          {x.staffDomain && <p>Allir með @{x.staffDomain}-netfang geta skráð sig inn sem ritstjórar án boðs.</p>}
          <Tip>Eftir fimm rangar tilraunir er lokað á innskráningu með lykilorði í 15 mínútur. Þá getur þú beðið, skráð þig inn með Google eða valið nýtt lykilorð með <B>Gleymdirðu lykilorðinu?</B>.</Tip>
        </>,
      },
      {
        id: 'valmynd', title: 'Valmyndin og hvað hver sér', summary: 'Stjórnandi, ritstjóri og hlutverk.', who: 'all',
        keywords: 'valmynd aðgangur hlutverk ritstjóri stjórnandi réttindi skoða vef',
        body: () => <>
          <p>Valmyndin vinstra megin sýnir aðeins það sem þú hefur aðgang að. Á síma opnast hún með hnappnum efst.</p>
          <ul>
            <li><B>Stjórnandi</B> sér allt, líka <B>Notendur</B> og <B>Aðgerðaskrá</B>.</li>
            <li><B>Ritstjóri</B> sér allt nema <B>Notendur</B> og <B>Aðgerðaskrá</B>.</li>
            <li>Notandi með <B>Hlutverk</B> sér aðeins þau svæði sem hlutverkið nær yfir, t.d. aðeins <B>Plöntuskrá</B>.</li>
          </ul>
          <p>Valmyndinni er skipt í þrjá hluta: <B>Plöntur</B> (Plöntuskrá og Vinsælast á óskalistum), <B>Fréttir</B> (Fréttir, Myndasöfn og Viðburðir og námskeið) og <B>Vefurinn</B> (síður, forsíða, auglýsingar, myndir og skjöl, umferð og notendur).</p>
          <p><B>Skoða vef</B> efst til hægri opnar vefinn í nýjum flipa. <B>Hjálp og leiðbeiningar</B> er neðst í valmyndinni.</p>
        </>,
      },
      {
        id: 'leit', title: 'Leit í vefumsjón', summary: 'Finna frétt, síðu eða leiðbeiningar fljótt (Ctrl K).', who: 'staff',
        keywords: 'leit leita finna ctrl k flýtileið leitarreitur efst',
        body: () => <>
          <p>Leitarreiturinn er efst á hverri síðu í vefumsjóninni. Smelltu í hann, eða ýttu á <kbd>Ctrl K</kbd>, og skrifaðu hluta af heiti.</p>
          <p>Leitin finnur fréttir, síður, viðburði og námskeið, myndasöfn og þessar leiðbeiningar. Stjórnendur finna líka notendur. Ekki þarf að skrifa íslenska stafi: „rosir“ finnur „Rósir“.</p>
          <Tip>Plöntu finnur þú hraðast með leitinni efst í <B>Plöntuskrá</B>. Þar má leita eftir íslensku eða latnesku heiti.</Tip>
        </>,
      },
      {
        id: 'vista-birta', title: 'Vista, birta og drög', summary: 'Munurinn á „Birta“, „Vista sem drög“ og „Taka úr birtingu“.', who: 'all',
        keywords: 'vista birta drög fela taka úr birtingu óbirt staða hætta við eyða',
        body: () => <>
          <ul>
            <li><B>Birta</B> vistar og setur efnið strax á vefinn. Þegar efnið er birt heitir hnappurinn <B>Vista</B>.</li>
            <li><B>Vista sem drög</B> vistar án þess að efnið sjáist á vefnum. Gott ef þú ætlar að klára seinna.</li>
            <li><B>Taka úr birtingu</B> felur birt efni aftur án þess að eyða því.</li>
            <li>Á síðum heitir aðalhnappurinn <B>Birta síðu</B> eða <B>Vista og birta</B>.</li>
            <li>Auglýsingar, myndasöfn og stillingar hafa aðeins <B>Vista</B>. Breytingin sést strax á vefnum.</li>
          </ul>
          <Warn>Vefumsjónin vistar ekki sjálfkrafa. Vafrinn varar þig við ef þú ferð af síðu með óvistuðum breytingum, en mundu að smella á hnappinn neðst áður en þú lokar.</Warn>
          <p>Staða hvers atriðis sést í listanum: <B>Drög</B> eða <B>Birt</B>. Til að eyða smellir þú á <B>Eyða</B> neðst og staðfestir.</p>
        </>,
      },
      {
        id: 'saga', title: 'Breytingasaga og endurheimta eldri útgáfu', summary: 'Sjá hver breytti hverju og sækja eldri útgáfu.', who: 'staff',
        keywords: 'saga breytingasaga endurheimta afturkalla mistök eldri útgáfa nýlegar breytingar aðgerðaskrá',
        body: () => <>
          <ol>
            <li>Opnaðu plöntuna, fréttina, síðuna eða annað atriði og smelltu á <B>Breytingasaga</B> neðst.</li>
            <li>Þar sést hvenær, hver og hvað var gert (Stofnaði, Breytti, Endurheimti …). Smelltu á heitið í dálkinum <B>Útgáfa</B> til að sjá textann.</li>
            <li>Smelltu á <B>Endurheimta</B> við þá útgáfu sem þú vilt fá aftur. Núverandi útgáfa geymist áfram í sögunni.</li>
          </ol>
          <p>Nýjustu breytingar á öllum vefnum sjást neðst á <B>Yfirliti</B> undir <B>Nýlegar breytingar</B>. Stjórnendur sjá allar aðgerðir, líka innskráningar, í <B>Aðgerðaskrá</B>.</p>
        </>,
      },
      {
        id: 'stika', title: 'Stjórnendaborðinn á vefnum', summary: 'Stikan efst á vefnum þegar þú ert innskráð/ur.', who: 'all',
        keywords: 'stika borði stjórnendaborði vefnum breyta síðu nýtt flýtileið útskrá',
        body: () => <>
          <p>Þegar þú ert innskráð/ur birtist stika efst á vefnum sjálfum. Hún sést aðeins hjá þér, ekki gestum.</p>
          <ul>
            <li><B>Vefumsjón</B> opnar vefumsjónina.</li>
            <li><B>Nýtt</B> býr til nýja frétt, viðburð eða albúm.</li>
            <li>Tengill til að breyta því sem þú ert að skoða, t.d. <B>Breyta frétt</B>, <B>Breyta síðu</B> eða <B>Breyta forsíðu</B>.</li>
            <li><B>Útskrá</B> skráir þig út.</li>
          </ul>
          <Tip>Fljótlegasta leiðin til að laga villu á vefnum: farðu á síðuna, smelltu á breytingatengilinn í stikunni, lagaðu og vistaðu.</Tip>
        </>,
      },
      {
        id: 'syn', title: 'Skoða vefumsjónina sem ritstjóri', summary: 'Sjá það sem ritstjórar sjá.', who: 'staff', adminOnly: true,
        keywords: 'sýn skoða sem ritstjóri prófa réttindi hætta',
        body: () => <>
          <p>Í fellilistanum <B>Sýn</B> efst velur þú <B>Ritstjóri</B>. Þá sérðu vefumsjónina eins og ritstjóri sér hana, t.d. til að leiðbeina nýjum starfsmanni.</p>
          <p>Borði efst minnir á að réttindin eru takmörkuð. Allar aðgerðir eru skráðar á þig. Smelltu á <B>Hætta</B> til að fá eigin aðgang aftur.</p>
        </>,
      },
    ],
  },
  {
    id: 'plontur', title: 'Plöntuskrá', intro: 'Plönturnar sem birtast á vefnum, hver á sinni síðu og á síðu síns flokks.',
    articles: [
      {
        id: 'skra-plontu', title: 'Skrá nýja plöntu', summary: 'Heiti, flokkur, mynd, lýsing og upplýsingar um ræktun.', who: 'staff',
        keywords: 'planta plöntur plöntuskrá skrá nýja plöntu heiti latneskt flokkur hæð blómgun birta harðgerð aðstæður hentar verð steinhæð', open: { href: '/stjorn/plontur/nytt', label: 'Skrá plöntu' },
        body: () => <>
          <ol>
            <li>Farðu í <B>Plöntuskrá</B> og smelltu á <B>Skrá plöntu</B>.</li>
            <li>Skrifaðu <B>Íslenskt heiti</B> (skylda), t.d. „Bóndarós“, og <B>Latneskt heiti</B> ef það er þekkt.</li>
            <li>Veldu <B>Flokkur</B> (skylda), t.d. Sumarblóm, Fjölæringar eða Rósir. Flokkurinn ræður á hvaða síðu plantan birtist.</li>
            <li>Veldu <B>Framboð</B> og <B>Mynd</B>. Skrifaðu <B>Lýsing</B> í ritlinum.</li>
            <li>Fylltu út <B>Hæð</B>, <B>Blóm og blómgunartími</B>, <B>Birta</B>, <B>Harðgerð</B>, <B>Aðstæður</B>, <B>Hentar í</B> og <B>Steinhæðaplanta</B> eftir þörfum. <B>Verð</B> er valfrjálst, t.d. „990 kr.“.</li>
            <li>Smelltu á <B>Birta</B>, eða <B>Vista sem drög</B> ef þú vilt klára seinna.</li>
          </ol>
          <p>Plantan fær eigin síðu á vefnum (/planta/…). Gestir geta leitað eftir heiti og síað eftir flokki og birtu, og valið aðeins plöntur sem eru „Til núna“.</p>
          <Tip>Eftir birtingu kemur hnappurinn <B>Skoða á vef</B> efst svo þú getir séð plöntuna eins og gestir sjá hana.</Tip>
        </>,
      },
      {
        id: 'breyta-plontu', title: 'Breyta plöntu eða taka hana af vefnum', summary: 'Finna plöntu, laga upplýsingar og fela hana.', who: 'staff',
        keywords: 'breyta plöntu laga leiðrétta fela taka úr birtingu eyða plöntu finna plöntu sía', open: { href: '/stjorn/plontur', label: 'Opna plöntuskrá' },
        body: () => <>
          <ol>
            <li>Í <B>Plöntuskrá</B> skrifar þú hluta af íslensku eða latnesku heiti í <B>Leit</B>. Einnig má sía eftir <B>Flokkur</B>, <B>Framboð</B> og <B>Staða</B>.</li>
            <li>Smelltu á heiti plöntunnar eða á <B>Breyta</B>.</li>
            <li>Lagaðu það sem þarf og smelltu á <B>Vista</B>.</li>
          </ol>
          <p>Ef plantan á ekki að sjást lengur smellir þú á <B>Taka úr birtingu</B>. Hún geymist þá í drögum og má birta aftur seinna. <B>Eyða</B> neðst eyðir henni alveg.</p>
          <Tip>Betra er að setja <B>Framboð</B> á „Ekki til núna“ en að taka plöntu af vefnum ef hún kemur aftur. Þá geta gestir áfram lesið um hana og sett hana á óskalista.</Tip>
        </>,
      },
      {
        id: 'plontuflokkar', title: 'Flokkar plantna', summary: 'Hvaða flokkar eru til og hvar þeir birtast.', who: 'staff',
        keywords: 'flokkur flokkar sumarblóm fjölæringar rósir tré runnar barrtré ávaxtatré berjarunnar klifurjurtir kryddjurtir matjurtir pottablóm flokkasíða',
        body: () => <>
          <p>Hver planta er í einum flokki:</p>
          <ul>
            <li>Sumarblóm, Fjölæringar og Rósir</li>
            <li>Lauffellandi tré og runnar, Barrtré og sígrænir runnar, og Ávaxtatré og berjarunnar</li>
            <li>Klifurjurtir, Mat- og kryddjurtir og Pottablóm</li>
          </ul>
          <p>Hver flokkur hefur sína síðu á vefnum. Það er síða í <B>Síður og valmynd</B> með <B>Efnislisti á síðunni</B> stillt á <B>Plöntur úr plöntuskrá</B>. Slóð síðunnar ræður hvaða flokkur birtist, t.d. plontur/rosir.</p>
          <Warn>Ekki breyta slóð flokkasíðu nema þú vitir hvað þú ert að gera. Þá hætta plönturnar að birtast á henni.</Warn>
        </>,
      },
      {
        id: 'frambod', title: 'Framboð: hvað er til núna', summary: 'Merkja plöntur „Til núna“, „Væntanleg“ eða „Ekki til núna“.', who: 'staff',
        keywords: 'framboð lager til núna væntanleg ekki til óvíst birgðir uppselt komið',
        body: () => <>
          <p>Reiturinn <B>Framboð</B> segir gestum hvort plantan fæst í Flóru:</p>
          <ul>
            <li><B>Til núna</B> birtist sem merki á plöntunni. Plöntur sem eru til núna birtast líka á forsíðunni.</li>
            <li><B>Væntanleg</B> og <B>Ekki til núna</B> láta gesti vita að hún fæst ekki í dag.</li>
            <li><B>Óvíst</B> sýnir ekkert merki.</li>
          </ul>
          <p>Gestir geta hakað við „Til núna“ á vefnum til að sjá aðeins það sem fæst. Í <B>Plöntuskrá</B> getur þú líka síað eftir <B>Framboð</B> til að fara yfir hvað er merkt til.</p>
          <Tip>Farðu reglulega yfir framboðið, t.d. þegar ný sending kemur eða eitthvað klárast. Gamlar upplýsingar valda því að fólk kemur að tómum bekk.</Tip>
        </>,
      },
      {
        id: 'plontumyndir', title: 'Myndir af plöntum', summary: 'Hvernig mynd hentar og hvar hún birtist.', who: 'staff',
        keywords: 'mynd plöntumynd ljósmynd plöntu hlaða upp stærð deila facebook',
        body: () => <>
          <ol>
            <li>Opnaðu plöntuna og farðu í reitinn <B>Mynd</B>.</li>
            <li>Smelltu á <B>Hlaða upp</B> til að velja mynd úr tölvunni eða símanum, eða á <B>Velja úr myndasafni</B> ef hún er þegar komin á vefinn.</li>
            <li>Smelltu á <B>Vista</B>.</li>
          </ol>
          <p>Myndin birtist á síðu plöntunnar, í plöntulistum og þegar plöntunni er deilt á Facebook. Stórar myndir eru minnkaðar sjálfkrafa.</p>
          <Tip>Bestar eru skýrar myndir af plöntunni í blóma, teknar í dagsbirtu. Myndin er oft skorin í ferning í listum, svo hafðu plöntuna á miðri myndinni.</Tip>
        </>,
      },
      {
        id: 'oskalistar', title: 'Vinsælast á óskalistum', summary: 'Hvaða plöntur gestir merkja oftast með hjarta.', who: 'staff',
        keywords: 'óskalisti óskalistar hjarta vinsælt vinsælast merkingar gestir áhugi pöntun', open: { href: '/stjorn/oskalistar', label: 'Opna óskalista' },
        body: () => <>
          <p>Gestir vefsins geta smellt á hjartað á plöntu til að setja hana á óskalista. Listinn er geymdur í vafra gestsins, svo hann getur skoðað hann aftur eða sýnt starfsfólki hann í símanum í búðinni.</p>
          <Warn>Óskalisti er aðeins merking. Gestir panta ekkert og Flóra fær engin skilaboð eða nöfn.</Warn>
          <ol>
            <li>Opnaðu <B>Vinsælast á óskalistum</B> undir <B>Plöntur</B>.</li>
            <li>Veldu <B>Tímabil</B> og <B>Flokkur</B> ef vill.</li>
            <li>Taflan sýnir hve oft hver planta var merkt á tímabilinu og hve margir hafa hana á listanum núna. <B>Breyta</B> opnar plöntuna.</li>
          </ol>
          <p>Engar persónuupplýsingar eru skráðar, aðeins hvaða planta var merkt og hvenær. Vinsælustu plönturnar sjást líka á <B>Yfirliti</B>.</p>
          <Tip>Notaðu listann þegar þú pantar inn eða velur plöntur á forsíðuna. Ef vinsæl planta er „Ekki til núna“ er hún kannski góð í næstu pöntun.</Tip>
        </>,
      },
    ],
  },
  {
    id: 'frettir', title: 'Fréttir og viðburðir',
    articles: [
      {
        id: 'skrifa-frett', title: 'Skrifa frétt eða tilboð', summary: 'Fyrirsögn, mynd, inngangur og texti, og svo birta.', who: 'staff',
        keywords: 'frétt fréttir tilboð skrifa ný frétt forsíðumynd inngangur höfundur albúm tegund viðburður námskeið', open: { href: '/stjorn/frettir/nytt', label: 'Skrá frétt' },
        body: () => <>
          <ol>
            <li>Farðu í <B>Fréttir</B> og smelltu á <B>Skrá frétt</B>.</li>
            <li>Skrifaðu <B>Fyrirsögn</B> (skylda) og veldu <B>Tegund</B>: Frétt eða Tilboð. Tilboð eru merkt sérstaklega á vefnum.</li>
            <li>Veldu <B>Forsíðumynd</B> með <B>Velja úr myndasafni</B> eða <B>Hlaða upp</B>. Myndin birtist í fréttalistum og þegar fréttinni er deilt á Facebook. <B>Fjarlægja</B> tekur hana af.</li>
            <li>Skrifaðu stuttan <B>Inngang</B>. Ef hann er tómur er byrjun textans notuð í fréttalistum.</li>
            <li>Skrifaðu fréttina í <B>Texti</B>. Sjá „Ritillinn“ hér fyrir neðan um fyrirsagnir, myndir og töflur.</li>
            <li>Fylltu út <B>Höfund</B> ef við á. Með <B>Tengdur viðburður eða námskeið</B> birtist viðburðurinn neðst í fréttinni. Með <B>Tengt myndaalbúm</B> fylgir albúm fréttinni.</li>
            <li><B>Lýsing fyrir leitarvélar og deilingu</B> er valfrjáls. Hún birtist hjá Google og á Facebook. Ef hún er tóm er inngangurinn notaður.</li>
            <li>Smelltu á <B>Birta</B>, eða <B>Vista sem drög</B> ef þú vilt klára seinna. <B>Forskoða</B> sýnir fréttina áður en hún er birt.</li>
          </ol>
          <Tip>Eftir birtingu kemur hnappurinn <B>Skoða á vef</B> efst svo þú getir séð fréttina eins og lesendur sjá hana.</Tip>
        </>,
      },
      {
        id: 'timasetja-frett', title: 'Tímasetja frétt eða láta hana hverfa', summary: '„Birtingartími“ og „Birtist til“.', who: 'staff',
        keywords: 'tímasetja birtingartími birtist til seinna framtíð sjálfkrafa dagsetning hverfa tilboð lýkur',
        body: () => <>
          <ol>
            <li>Skrifaðu fréttina eins og venjulega.</li>
            <li>Settu dagsetningu og klukkutíma í framtíðinni í <B>Birtingartími</B>.</li>
            <li>Smelltu á <B>Birta</B>. Fréttin sést ekki á vefnum fyrr en tíminn kemur.</li>
          </ol>
          <p>Ef <B>Birtingartími</B> er tómur þegar þú birtir er núverandi tími settur.</p>
          <p>Með <B>Birtist til</B> hverfur fréttin sjálfkrafa af forsíðu og fréttalistum á þeim tíma. Það hentar t.d. tilboði sem gildir til helgar. Tómt þýðir að fréttin birtist alltaf.</p>
        </>,
      },
      {
        id: 'skra-vidburd', title: 'Skrá viðburð eða námskeið', summary: 'Birtist í viðburðalistanum og á forsíðu.', who: 'staff',
        keywords: 'viðburður námskeið skrá dagskrá dagatal fram undan skráningarfrestur kynning', open: { href: '/stjorn/vidburdir/nytt', label: 'Skrá viðburð eða námskeið' },
        body: () => <>
          <ol>
            <li>Farðu í <B>Viðburðir og námskeið</B> og smelltu á <B>Skrá viðburð eða námskeið</B>.</li>
            <li>Fylltu út <B>Heiti</B>, <B>Tegund</B> (Viðburður eða Námskeið), <B>Hefst</B> og <B>Lýkur</B>, og <B>Staðsetning</B>.</li>
            <li>Bættu við <B>Skráningarfrestur</B>, <B>Tengill á skráningu eða nánari upplýsingar</B>, <B>Mynd</B>, <B>Skjal (PDF)</B> og <B>Lýsing</B> eftir þörfum.</li>
            <li>Smelltu á <B>Birta</B>.</li>
          </ol>
          <p>Viðburðurinn fær eigin síðu á vefnum. Fréttir sem eru tengdar honum birtast þar líka.</p>
          <Tip>Þarf fólk að skrá sig á námskeiðið? Búðu til skráningarform (sjá „Skráningarform á síðu“) og settu slóð þess í <B>Tengill á skráningu eða nánari upplýsingar</B>.</Tip>
        </>,
      },
    ],
  },
  {
    id: 'ritill', title: 'Ritillinn', intro: 'Textareiturinn sem er notaður í plöntum, fréttum, viðburðum, síðum og víðar.',
    articles: [
      {
        id: 'ritill-grunnur', title: 'Fyrirsagnir, feitletur og listar', summary: 'Hnapparnir í ritlinum.', who: 'all',
        keywords: 'ritill fyrirsögn feitletur skáletur listi punktalisti númeraður tilvitnun hreinsa snið word',
        body: () => <>
          <ul>
            <li>Fyrsti fellilistinn velur <B>Málsgrein</B>, <B>Fyrirsögn</B>, <B>Undirfyrirsögn</B> eða <B>Smáfyrirsögn</B>. Notaðu fyrirsagnir til að skipta löngum texta í kafla.</li>
            <li>Feitletur og skáletur, punktalisti og númeraður listi, tilvitnun og jöfnun.</li>
            <li>Hnappurinn til að hreinsa snið fjarlægir lit og letur sem fylgdi texta sem var afritaður úr Word eða tölvupósti.</li>
          </ul>
          <Tip>Afritaðu helst texta úr Word sem hreinan texta, eða hreinsaðu sniðið á eftir. Þá lítur hann eins út og annar texti á vefnum.</Tip>
        </>,
      },
      {
        id: 'ritill-tenglar', title: 'Tenglar og tenglalisti', summary: 'Tengja á aðra síðu, skjal eða netfang.', who: 'all',
        keywords: 'tengill hlekkur link tenglalisti skjal pdf netfang',
        body: () => <>
          <ol>
            <li>Veldu textann sem á að verða tengill og smelltu á tengilhnappinn.</li>
            <li>Skrifaðu slóðina, eða smelltu á möppuna til að velja skjal í glugganum <B>Velja úr myndasafni</B>.</li>
          </ol>
          <p>Til að fá snyrtilegan lista af skjölum eða tenglum: búðu til punktalista með tenglunum, settu bendilinn í hann og veldu <B>Tenglalisti</B> í seinni fellilistanum.</p>
        </>,
      },
      {
        id: 'ritill-myndir', title: 'Setja mynd inn í texta', summary: 'Úr myndasafni, með upphleðslu eða líma inn.', who: 'all',
        keywords: 'mynd setja inn mynd myndasafn líma upphleðsla texti ritill',
        body: () => <>
          <ol>
            <li>Settu bendilinn þar sem myndin á að koma og smelltu á myndahnappinn.</li>
            <li>Smelltu á möppuna til að opna <B>Velja úr myndasafni</B>. Þar getur þú leitað eftir skráarheiti eða smellt á <B>Hlaða upp nýrri</B>.</li>
            <li>Skrifaðu stutta lýsingu á myndinni (fyrir skjálesara) og staðfestu.</li>
          </ol>
          <p>Þú getur líka límt mynd beint inn í textann. Hún er þá hlaðin upp sjálfkrafa.</p>
        </>,
      },
      {
        id: 'ritill-toflur', title: 'Töflur og Excel', summary: 'Búa til töflu eða líma inn úr Excel.', who: 'all',
        keywords: 'tafla töflur excel líma dálkar raðir verðlisti',
        body: () => <>
          <p>Auðveldast er að afrita töfluna úr Excel og líma beint inn í ritilinn, t.d. verðlista. Annars smellir þú á töfluhnappinn og velur fjölda raða og dálka.</p>
          <p>Nýjar töflur verða jafnbreiðar textanum.</p>
        </>,
      },
      {
        id: 'ritill-myndband', title: 'Myndband af YouTube eða Vimeo', summary: 'Fella myndband inn í texta.', who: 'all',
        keywords: 'myndband youtube vimeo video fella inn media',
        body: () => <>
          <ol>
            <li>Afritaðu slóð myndbandsins á YouTube eða Vimeo.</li>
            <li>Smelltu á miðlahnappinn í ritlinum og límdu slóðina.</li>
          </ol>
          <p>Myndbönd frá öðrum vefjum eru fjarlægð úr textanum við vistun. Settu frekar tengil á þau.</p>
        </>,
      },
    ],
  },
  {
    id: 'skrar', title: 'Myndir og skjöl',
    articles: [
      {
        id: 'hlada-upp', title: 'Hlaða upp myndum og skjölum', summary: 'Draga skrár inn eða velja þær.', who: 'all',
        keywords: 'hlaða upp mynd skjal pdf upphleðsla stærð mb myndasafn afrita slóð velja úr myndasafni', open: { href: '/stjorn/skrar', label: 'Opna myndir og skjöl' },
        body: () => <>
          <ol>
            <li>Farðu í <B>Myndir og skjöl</B>, flipann <B>Allar myndir og skjöl</B>.</li>
            <li>Dragðu skrár inn á svæðið efst, eða smelltu á <B>veldu skrár</B>. Hægt er að velja margar í einu.</li>
            <li>Smelltu á <B>Afrita slóð</B> við skrána ef þú þarft slóðina hennar.</li>
          </ol>
          <p>Leyfðar eru myndir (jpg, png, gif, webp, svg), PDF, Word, Excel og PowerPoint, mest 25 MB hver skrá. Stórar myndir eru minnkaðar sjálfkrafa.</p>
          <Tip>Oftast þarf ekki að fara hingað fyrst: <B>Hlaða upp</B> og <B>Velja úr myndasafni</B> við myndareit, og myndahnappurinn í ritlinum, setja skrána beint í safnið.</Tip>
        </>,
      },
      {
        id: 'eyda-skra', title: 'Eyða mynd eða skjali', summary: 'Og af hverju það gengur stundum ekki.', who: 'all',
        keywords: 'eyða mynd eyða skjali notuð get ekki eytt eyða völdum',
        body: () => <>
          <p>Smelltu á <B>Eyða</B> við skrána, eða hakaðu við fleiri og smelltu á <B>Eyða völdum</B>.</p>
          <p>Ef skráin er notuð einhvers staðar á vefnum (plöntu, síðu, frétt, albúmi …) er henni ekki eytt. Skilaboðin segja hvar hún er notuð. Fjarlægðu hana þaðan fyrst.</p>
        </>,
      },
      {
        id: 'myndasofn', title: 'Myndasafn (albúm)', summary: 'Búa til albúm, hlaða inn myndum og raða.', who: 'staff',
        keywords: 'myndasafn albúm myndir myndatexti röð ljósmyndir færa', open: { href: '/stjorn/myndasofn/nytt', label: 'Skrá albúm' },
        body: () => <>
          <ol>
            <li>Í <B>Myndasöfn</B> smellir þú á <B>Skrá albúm</B>.</li>
            <li>Fylltu út <B>Heiti</B> og <B>Dagsetningu</B>, og <B>Tengdur viðburður</B> ef við á. Vistaðu. Þá birtist svæðið <B>Myndir í albúminu</B>.</li>
            <li>Dragðu myndirnar inn, eða smelltu á <B>veldu myndir</B>. Þær minnka sjálfkrafa.</li>
            <li>Skrifaðu <B>Myndatexta</B>, dragðu myndir til að breyta röð og smelltu á <B>Vista myndatexta og röð</B>.</li>
          </ol>
          <p>Ef engin <B>Forsíðumynd</B> er valin er fyrsta myndin notuð. Nýjustu albúmin birtast neðst á forsíðunni. Myndum er eytt með því að haka við <B>Eyða</B> og vista.</p>
          <p>Myndir má færa í annað albúm: dragðu mynd á albúm undir <B>Færa myndir í annað albúm</B>, eða hakaðu við <B>Færa</B> á myndunum, veldu albúm og smelltu á <B>Færa valdar myndir</B>.</p>
        </>,
      },
    ],
  },
  {
    id: 'samskipti', title: 'Samskipti (fréttabréf)',
    articles: [
      {
        id: 'senda-post', title: 'Senda fréttabréf', summary: 'Efni, viðtakendur, prufupóstur og sending.', who: 'staff', feature: 'samskipti',
        keywords: 'fjölpóstur tölvupóstur fréttabréf senda póst útsending viðtakendur samskipti tímasetja prufupóstur', open: { href: '/stjorn/samskipti', label: 'Opna samskipti' },
        body: () => <>
          <ol>
            <li>Í <B>Samskipti</B> smellir þú á <B>Senda tölvupóst</B>. Pósturinn vistast sjálfkrafa á meðan þú skrifar.</li>
            <li>Veldu hausmynd ef vill og skrifaðu meginmálið. Það má byrja á eldri pósti. <B>Forskoða</B> sýnir póstinn eins og hann birtist.</li>
            <li>Veldu <B>Viðtakendur</B>. Fjöldinn sést undir.</li>
            <li>Skrifaðu <B>Efnislína</B>. Smelltu á <B>Senda prufupóst</B>, opnaðu hann og prófaðu hlekkina.</li>
            <li>Veldu <B>Senda núna</B> eða <B>Tímasetja</B> og sendu.</li>
          </ol>
          <p>Hver fær aðeins einn póst þótt hann sé í fleiri hópum. Þeir sem hafa afskráð sig fá hann ekki. Neðst í hverjum pósti er tengill til að afskrá sig.</p>
        </>,
      },
      {
        id: 'tengilidir', title: 'Tengiliðir', summary: 'Hverjir fá póstinn og hvernig þeim er bætt við.', who: 'staff', feature: 'samskipti',
        keywords: 'tengiliðir póstlisti netföng flytja inn excel afskrá bæta við tengilið',
        body: () => <>
          <ul>
            <li>Opnaðu flipann <B>Tengiliðir</B> í <B>Samskipti</B>.</li>
            <li>Einum er bætt við með <B>Bæta við tengilið</B>, mörgum í einu með <B>Flytja inn úr Excel</B>: afritaðu dálkana Nafn, Netfang, Sími og Hlutverk úr Excel og límdu þá inn.</li>
          </ul>
          <Warn>Sendu aðeins fréttabréf til fólks sem hefur beðið um það.</Warn>
        </>,
      },
      {
        id: 'nidurstodur', title: 'Niðurstöður útsendingar', summary: 'Afhent, opnað, smellir og hverjir fengu ekki póstinn.', who: 'staff', feature: 'samskipti',
        keywords: 'niðurstöður afhent opnað smellir mistókst framhaldsútsending',
        body: () => <>
          <p>Smelltu á <B>Sjá niðurstöður</B> við senda útsendingu. Þar sést hve margir fengu póstinn (<B>Afhent</B>), hve mörgum mistókst, hve margir opnuðu og smelltu, og <B>Hverjir fengu ekki skilaboðin?</B>.</p>
          <p><B>Búa til framhaldsútsendingu</B> býr til nýjan póst, t.d. til þeirra sem opnuðu ekki þann fyrri.</p>
        </>,
      },
    ],
  },
  {
    id: 'vefurinn', title: 'Vefurinn', intro: 'Síður, valmynd, forsíða, opnunartími, auglýsingar, umferð og notendur.',
    articles: [
      {
        id: 'ny-sida', title: 'Búa til nýja síðu eða undirsíðu', summary: 'Tegund síðu, titill, yfirsíða og hvort hún sé í valmynd.', who: 'staff',
        keywords: 'ný síða undirsíða búa til síðu stofna slóð yfirsíða valmynd tegund', open: { href: '/stjorn/sidur', label: 'Opna síður og valmynd' },
        body: () => <>
          <ol>
            <li>Farðu í <B>Síður og valmynd</B>.</li>
            <li>Fyrir undirsíðu smellir þú á <B>Bæta við undirsíðu</B> í línu yfirsíðunnar. Fyrir síðu á efsta stigi smellir þú á <B>Ný síða</B>.</li>
            <li>Veldu hvers konar síðu þú vilt: venjulega síðu, skráningarform, yfirlitssíðu, kafla í felligluggum eða lista yfir fréttir, viðburði eða myndasöfn. Þessu má breyta síðar undir <B>Efnislisti á síðunni</B>.</li>
            <li>Skrifaðu <B>Titil</B>. <B>Slóð</B> verður til sjálfkrafa úr titlinum (aðeins litlir stafir, tölur og bandstrik).</li>
            <li>Athugaðu að rétt <B>Yfirsíða</B> sé valin og hakaðu í <B>Sýna í valmynd</B> ef síðan á að sjást í valmyndinni.</li>
            <li>Skrifaðu efnið í <B>Texti</B> og smelltu á <B>Birta síðu</B>.</li>
          </ol>
          <Tip>Efstu síðurnar sem eru „í valmynd“ mynda aðalvalmynd vefsins og undirsíður þeirra birtast undir þeim.</Tip>
        </>,
      },
      {
        id: 'skraningarform', title: 'Skráningarform á síðu', summary: 'Taka við skráningum á námskeið eða viðburð.', who: 'staff',
        keywords: 'skráning skráningarform form námskeið skráningar csv excel lokadagur hámarksfjöldi staðfesting', open: { href: '/stjorn/sidur/nytt?gerd=skraning', label: 'Búa til skráningarform' },
        body: () => <>
          <ol>
            <li>Í <B>Síður og valmynd</B> smellir þú á <B>Ný síða</B> og velur <B>Skráningarform</B>. Skrifaðu titil og texta síðunnar og vistaðu.</li>
            <li>Smelltu á <B>Reitir og stillingar formsins</B>. Þar raðar þú reitum, velur tegund hvers reits og hvort hann sé skylda.</li>
            <li>Stilltu <B>Síðasti skráningardagur</B> og <B>Hámarksfjöldi skráninga</B> ef þarf, og hver fær tilkynningu um hverja skráningu.</li>
            <li>Hakaðu við <B>Senda staðfestingu í tölvupósti</B> ef sá sem skráir sig á að fá staðfestingu. Formið þarf þá netfangsreit.</li>
          </ol>
          <p>Skráningarnar sjást undir <B>Skoða skráningar</B> á síðunni í vefumsjón og <B>Sækja skráningar (CSV)</B> gefur skrá sem opnast í Excel.</p>
        </>,
      },
      {
        id: 'laga-sidu', title: 'Laga texta á síðu', summary: 'Finna síðuna og breyta efninu.', who: 'staff',
        keywords: 'laga síðu breyta síðu texti villa leiðrétta uppfæra',
        body: () => <>
          <p>Fljótlegast er að fara á síðuna á vefnum og smella á <B>Breyta síðu</B> í stikunni efst. Annars:</p>
          <ol>
            <li>Farðu í <B>Síður og valmynd</B> og smelltu á heiti síðunnar. Undirsíður sem birtast sem felligluggar sjást með <B>Sýna … kafla</B>.</li>
            <li>Breyttu textanum í <B>Texti</B>.</li>
            <li>Smelltu á <B>Vista og birta</B> og svo <B>Skoða á vef</B> til að sjá útkomuna.</li>
          </ol>
          <Tip>Ef þú gerir mistök getur þú sótt eldri útgáfu í <B>Breytingasaga</B>.</Tip>
        </>,
      },
      {
        id: 'rod-sidna', title: 'Röð síðna, fela síðu og eyða', summary: 'Færa upp og niður, taka úr valmynd eða eyða síðu.', who: 'staff',
        keywords: 'röð færa upp niður fela síðu eyða síðu valmynd falin slóð breyta',
        body: () => <>
          <ul>
            <li><B>Röð:</B> notaðu örvarnar <B>Færa upp</B> og <B>Færa niður</B> í listanum.</li>
            <li><B>Taka úr valmynd:</B> taktu hakið úr <B>Sýna í valmynd</B>. Síðan er áfram til á slóðinni sinni og merkt <B>Falin</B> í listanum.</li>
            <li><B>Fela síðu alveg:</B> smelltu á <B>Vista sem drög</B>.</li>
            <li><B>Eyða:</B> <B>Eyða síðu</B> neðst. Undirsíður færast þá á efsta stig.</li>
          </ul>
          <p>Ef slóð síðu er breytt fylgja undirsíðurnar með og gamla slóðin vísar sjálfkrafa á þá nýju.</p>
        </>,
      },
      {
        id: 'efnislisti', title: 'Sýna plöntur, fréttir eða viðburði á síðu', summary: 'Reiturinn „Efnislisti á síðunni“.', who: 'staff',
        keywords: 'efnislisti plöntur fréttalisti viðburðir námskeið myndasöfn hafa samband kort undirsíður handbók samstarfsaðilar',
        body: () => <>
          <p>Í <B>Efnislisti á síðunni</B> velur þú hvað birtist fyrir neðan texta síðunnar, t.d.:</p>
          <ul>
            <li><B>Plöntur úr plöntuskrá</B>: flokkurinn fer eftir slóð síðunnar, t.d. plontur/rosir</li>
            <li><B>Fréttalisti</B>, <B>Viðburðir og námskeið</B> og <B>Myndasöfn</B></li>
            <li><B>Hafa samband: upplýsingar og kort</B> og <B>Samstarfsaðilar</B></li>
            <li><B>Listi yfir undirsíður</B>, <B>Undirsíður á einni síðu, hver í felliglugga</B> og <B>Vísa beint á fyrstu undirsíðu</B></li>
            <li><B>Skráningarform (t.d. skráning á námskeið)</B> og <B>Handbók: ein síða með leit og efnisyfirliti</B></li>
          </ul>
          <p>Efnið í listanum kemur sjálfkrafa úr viðkomandi hluta vefumsjónarinnar, svo síðan uppfærist þegar t.d. ný planta eða frétt er birt.</p>
        </>,
      },
      {
        id: 'forsida', title: 'Breyta forsíðunni', summary: 'Stóra myndin, tilkynningaborði og mynd í „Komdu í heimsókn“.', who: 'staff',
        keywords: 'forsíða stóra myndin forsíðumynd tilkynning borði hnappur komdu í heimsókn', open: { href: '/stjorn/stillingar', label: 'Opna forsíðu og stillingar' },
        body: () => <>
          <p>Farðu í <B>Forsíða og stillingar</B>:</p>
          <ul>
            <li><B>Stóra myndin efst á forsíðu:</B> <B>Fyrirsögn</B>, <B>Stuttur texti</B>, <B>Texti á hnappi</B>, <B>Slóð hnapps</B> og <B>Mynd</B>. Ef fyrirsögnin er tóm er stóra myndin falin. Myndin þarf að vera minnst 1600 px á breidd, annars birtist viðvörun.</li>
            <li><B>Tilkynningaborði efst á öllum síðum:</B> skrifaðu texta til að sýna mikilvæga tilkynningu, t.d. „Vetrarlokun frá 6. október“. Tómt felur borðann.</li>
            <li><B>Mynd í „Komdu í heimsókn“ á forsíðu</B>: myndin við opnunartímann og heimilisfangið.</li>
          </ul>
          <p>Smelltu á <B>Vista</B> neðst.</p>
          <Tip>Í <B>Slóð hnapps</B> getur þú valið síðu eða viðburð úr listanum, eða skrifað slóð.</Tip>
        </>,
      },
      {
        id: 'opnunartimi', title: 'Opnunartími og tengiliðir', summary: 'Opnunartími, heimilisfang, sími, netfang, Facebook og Instagram.', who: 'staff',
        keywords: 'opnunartími opið lokað jól páskar sumar vetur heimilisfang sími netfang miðlar facebook instagram tiktok youtube', open: { href: '/stjorn/stillingar', label: 'Opna forsíðu og stillingar' },
        body: () => <>
          <p>Í <B>Forsíða og stillingar</B>, undir <B>Opnunartími</B>:</p>
          <ul>
            <li><B>Stutt lína efst á öllum síðum</B>, t.d. „Opið alla daga kl. 10–18“.</li>
            <li><B>Opnunartími í fæti og á forsíðu</B>: ein lína fyrir hvert tímabil. Fyrst heiti, svo lóðrétt strik og svo tími, t.d. „Sumar (maí–september) | Alla daga kl. 10–18“.</li>
          </ul>
          <p>Neðar eru <B>Heimilisfang</B>, <B>Sími</B> og <B>Netfang</B> Flóru, og slóðir á Facebook, Instagram, TikTok og YouTube. Þetta birtist neðst á öllum síðum. Smelltu á <B>Vista</B>.</p>
          <Tip>Breyttu opnunartímanum tímanlega fyrir hátíðir. Fyrir stuttar breytingar, t.d. lokað einn dag, er líka gott að nota tilkynningaborðann.</Tip>
        </>,
      },
      {
        id: 'auglysingar', title: 'Auglýsingar á forsíðu', summary: 'Borðar og dálkur á forsíðunni.', who: 'staff', feature: 'auglysingar',
        keywords: 'auglýsing auglýsingar borði auglýsingapláss mynd tengill birtist frá til', open: { href: '/stjorn/auglysingar', label: 'Opna auglýsingar' },
        body: () => <>
          <ol>
            <li>Í <B>Auglýsingar</B> smellir þú á <B>Skrá auglýsingu</B>.</li>
            <li>Skrifaðu <B>Heiti (sést ekki á vefnum)</B> og veldu <B>Auglýsingapláss</B>.</li>
            <li>Hladdu upp mynd í <B>Auglýsing (mynd)</B> í stærðinni sem plássið gefur upp, t.d. 1200 × 200 px. Bættu við <B>Tengill</B> ef smellt á að opna síðu.</li>
            <li>Með <B>Birtist frá</B> og <B>Birtist til</B> birtist auglýsingin og hverfur sjálfkrafa. <B>Birta</B>: Nei felur hana. Smelltu á <B>Vista</B>.</li>
          </ol>
          <p>Ef fleiri en ein auglýsing er í sama plássi birtist ein þeirra af handahófi.</p>
        </>,
      },
      {
        id: 'umferd', title: 'Umferð um vefinn', summary: 'Flettingar, gestir, síður, uppruni, leit, brotnir tenglar og niðurhal.', who: 'staff',
        keywords: 'umferð tölfræði flettingar gestir analytics heimsóknir bæjarfélög netkerfi leit 404 brotnir tenglar tilvísun niðurhal skjöl tæki vafrar lönd fréttabréf csv sími',
        open: { href: '/stjorn/umferd', label: 'Opna Umferð' },
        body: () => <>
          <p><B>Umferð</B> sýnir hvernig opni vefurinn er notaður. Talningin notar engar vafrakökur og geymir engar IP-tölur. Hver gestur er talinn einu sinni á dag. Leitarvélar og vefumsjónin eru ekki talin.</p>
          <ol>
            <li>Veldu <B>Tímabil</B> eða skrifaðu dagsetningar í <B>Frá</B> og <B>Til</B> og smelltu á <B>Sía</B>.</li>
            <li><B>Yfirlit</B>: flettingar, gestir, flettingar á dag, tími dags, vikudagar, vinsælustu síður og uppruni.</li>
            <li><B>Síður</B>: allar síður með titli og breytingu frá fyrra tímabili. Smelltu á síðu til að sjá umferð hennar dag frá degi og hvaðan gestir komu á hana.</li>
            <li><B>Uppruni</B>: Google, Facebook, beint o.fl., og á hvaða síðu gestir lenda.</li>
            <li><B>Gestir og tæki</B>: sími, spjaldtölva eða tölva, vafrar, stýrikerfi, lönd, bæjarfélög og netkerfi. Allt eru samtölur. Einstakir gestir eru aldrei raktir.</li>
            <li><B>Leit</B>: hvað fólk leitar að á vefnum, og leitir sem skiluðu engu. Þær sýna plöntur eða efni sem vantar, eða er kallað öðru nafni.</li>
            <li><B>Brotnir tenglar og skjöl</B>: slóðir sem fundust ekki (404) og hve oft skjöl voru sótt. Stjórnandi getur skrifað nýja slóð við brotinn tengil og smellt á <B>Vista</B>. Þá er gestum vísað þangað.</li>
          </ol>
          <p>Hver tafla hefur hnappinn <B>Sækja (CSV)</B> sem opnast í Excel.</p>
        </>,
      },
      {
        id: 'notendur', title: 'Notendur og aðgangur', summary: 'Stofna starfsmann, velja aðgang og loka aðgangi.', who: 'staff', adminOnly: true,
        keywords: 'notandi starfsmaður nýr notandi aðgangur hlutverk starfsheiti framkvæmdastjóri sumarstarfsfólk tímabundinn gildistími loka aðgangi lykilorð boð', open: { href: '/stjorn/notendur', label: 'Opna notendur' },
        body: (x) => <>
          <ol>
            <li>Í <B>Notendur</B>, undir <B>Nýr starfsmaður</B>, fyllir þú út <B>Nafn</B>, <B>Netfang</B>, <B>Sími</B> og <B>Starfsheiti</B> (t.d. Framkvæmdastjóri).</li>
            <li>Veldu <B>Aðgangur</B>: <B>Stjórnandi</B> eða <B>Ritstjóri</B>, eða hlutverk.</li>
            <li>Settu <B>Lykilorð</B> (minnst 10 stafir), endurtaktu það og láttu starfsmanninn fá það. Eða hakaðu við <B>Senda líka boð í tölvupósti</B>. Boðið gildir í 7 daga.</li>
            <li>Smelltu á <B>Stofna notanda</B>.</li>
          </ol>
          <p><B>Hlutverk</B> gefa aðgang að völdum svæðum, t.d. starfsmanni sem sér aðeins um <B>Plöntuskrá</B>. Undir <B>Hlutverk</B> á sömu síðu smellir þú á <B>Nýtt hlutverk</B>, skrifar <B>Heiti hlutverks</B>, hakar við svæðin og smellir á <B>Vista hlutverk</B>. Breyting gildir strax fyrir alla sem hafa hlutverkið.</p>
          <p><B>Aðgangur gildir til</B> gefur tímabundinn aðgang, t.d. sumarstarfsfólki. Eftir þann dag getur notandinn ekki skráð sig inn.</p>
          <p>Til að breyta aðgangi smellir þú á <B>Breyta</B> við notandann. Til að loka á notanda velur þú <B>Staða</B>: <B>Lokaður</B>. Hann er þá skráður út strax. Þú getur ekki breytt eða lokað eigin aðgangi.</p>
          {x.staffDomain && <Tip>Allir með @{x.staffDomain}-netfang geta skráð sig inn sem ritstjórar og þurfa ekki boð.</Tip>}
        </>,
      },
      {
        id: 'adgerdaskra', title: 'Aðgerðaskrá', summary: 'Hver gerði hvað og hvenær.', who: 'staff', adminOnly: true,
        keywords: 'aðgerðaskrá aðgerðir log skráning hver breytti eyddi innskráningar öryggi', open: { href: '/stjorn/adgerdir', label: 'Opna aðgerðaskrá' },
        body: () => <>
          <p><B>Aðgerðaskrá</B> sýnir allar skráðar aðgerðir í vefumsjón: hver stofnaði, breytti eða eyddi efni og hvenær, og innskráningar.</p>
          <p>Eldri útgáfur efnis eru opnaðar úr <B>Breytingasaga</B> hvers atriðis.</p>
        </>,
      },
    ],
  },
  {
    id: 'vandamal', title: 'Algeng vandamál',
    articles: [
      {
        id: 'sest-ekki', title: 'Breytingin sést ekki á vefnum', summary: 'Vistaðirðu og er efnið birt?', who: 'all',
        keywords: 'sést ekki birtist ekki vefnum breyting virkar ekki planta frétt',
        body: () => <>
          <ul>
            <li>Athugaðu að staðan sé <B>Birt</B>, ekki <B>Drög</B>.</li>
            <li>Ef <B>Birtingartími</B> fréttar er í framtíðinni birtist hún ekki fyrr. Ef <B>Birtist til</B> er liðinn er hún horfin.</li>
            <li>Planta birtist aðeins á flokkasíðu síns <B>Flokks</B>. Athugaðu að réttur flokkur sé valinn.</li>
            <li>Endurhlaðið síðuna á vefnum, eða opnaðu hana í nýjum flipa. Það getur tekið allt að mínútu þar til breytingin sést.</li>
            <li>Síður sem eru ekki í valmynd finnast aðeins með slóðinni eða leit.</li>
          </ul>
        </>,
      },
      {
        id: 'facebook-mynd', title: 'Facebook sýnir gamla mynd eða engan texta', summary: 'Þegar plöntu, frétt eða síðu er deilt.', who: 'staff',
        keywords: 'facebook deila deiling mynd messenger gömul mynd',
        body: () => <>
          <p>Facebook geymir upplýsingar um síður í smá tíma. Opnaðu Sharing Debugger hjá Facebook (developers.facebook.com/tools/debug), límdu slóðina og smelltu á „Scrape Again“.</p>
          <p>Planta sýnir <B>Mynd</B> sína og frétt sýnir <B>Forsíðumynd</B> sína. Ef engin mynd er valin er sjálfgefin deilimynd Flóru notuð.</p>
        </>,
      },
      {
        id: 'mynd-vandi', title: 'Mynd kemst ekki inn eða er of stór', summary: 'Skráartegundir og stærð.', who: 'all',
        keywords: 'mynd of stór hleðst ekki upp villa skráartegund heic iphone mb',
        body: () => <>
          <p>Skrár mega vera mest 25 MB. Ef villan „Skráartegundin er ekki leyfð“ kemur er skráin ekki mynd (jpg, png, gif, webp eða svg), PDF, Word, Excel eða PowerPoint. HEIC-myndir úr iPhone þarf fyrst að vista sem JPG.</p>
          <p>Ef upphleðslan stöðvast skaltu athuga nettenginguna og reyna aftur.</p>
        </>,
      },
      {
        id: 'kemst-ekki-inn', title: 'Ég kemst ekki inn', summary: 'Rangt lykilorð, útrunninn tengill eða enginn aðgangur.', who: 'all',
        keywords: 'kemst ekki inn innskráning virkar ekki rangt lykilorð útrunninn tengill enginn aðgangur læst',
        body: () => <>
          <ul>
            <li>„Netfang eða lykilorð er rangt“: veldu nýtt lykilorð með <B>Gleymdirðu lykilorðinu?</B>.</li>
            <li>„Tengillinn virkar ekki“: tengillinn er útrunninn eða hefur verið notaður. Smelltu á <B>Fá nýjan tengil</B>.</li>
            <li>„Þetta netfang hefur ekki aðgang að vefumsjón“: stjórnandi þarf að stofna þig sem notanda. Eða aðgangurinn þinn hefur verið lokaður eða er útrunninn.</li>
            <li>Kemur pósturinn ekki? Kíktu í ruslpóstinn.</li>
          </ul>
        </>,
      },
      {
        id: 'hafa-samband', title: 'Fannstu ekki svarið?', summary: 'Hafðu samband við stjórnanda vefsins.', who: 'all',
        keywords: 'hjálp samband stjórnandi spurning villa tilkynna',
        body: (x) => <>
          <p>Hafðu samband við stjórnanda vefsins, eða við Flóru <Contact x={x} />. Lýstu hvað þú varst að gera, á hvaða síðu, og hvað gerðist.</p>
        </>,
      },
    ],
  },
];

const QUICK: { id: string; icon: IconName; title: string; text: string }[] = [
  { id: 'skra-plontu', icon: 'leaf', title: 'Skrá plöntu', text: 'Ný planta í plöntuskrána' },
  { id: 'frambod', icon: 'leaf', title: 'Hvað er til núna', text: 'Uppfæra framboð plantna' },
  { id: 'skrifa-frett', icon: 'news', title: 'Skrifa frétt', text: 'Frá fyrirsögn til birtingar' },
  { id: 'skra-vidburd', icon: 'calendar', title: 'Skrá viðburð', text: 'Viðburður eða námskeið' },
  { id: 'opnunartimi', icon: 'clock', title: 'Opnunartími', text: 'Breyta opnunartíma' },
  { id: 'oskalistar', icon: 'heart', title: 'Óskalistar', text: 'Hvað gestir vilja helst' },
  { id: 'ritill-myndir', icon: 'image', title: 'Setja inn mynd', text: 'Í frétt eða á síðu' },
  { id: 'ny-sida', icon: 'layers', title: 'Búa til síðu', text: 'Ný síða eða undirsíða' },
];

/** Sjálfgefin staða viðbóta (ef ekki er vitað hvað er virkt) */
const DEFAULT_FLAGS: Flags = Object.fromEntries(FEATURES.map((f) => [f.key, !f.soon && f.default]));

/** Hvaða leiðbeiningar notandinn sér: aðeins það sem hann hefur aðgang að og viðbætur sem eru virkar. */
function seesFor(u: User, flags: Flags = DEFAULT_FLAGS) {
  const staff = isStaff(u);
  return (a: Article) => {
    if (a.feature && !flags[a.feature]) return false;
    if (a.who === 'club') return !staff;
    if (a.who === 'staff') return staff && (!a.adminOnly || u.role === 'admin');
    return true;
  };
}

/** Lágstafir án kommna, ð/þ/æ/ö umrituð, svo leit verði óháð stafsetningu (sama regla og í admin.js). */
export const fold = (s: string) => s.toLowerCase().replace(/ð/g, 'd').replace(/þ/g, 'th').replace(/æ/g, 'ae').replace(/ö/g, 'o')
  .normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Leiðbeiningar sem notandinn sér, til leitar í efstu stikunni. Án flags er miðað við sjálfgefnar viðbætur. */
export function helpIndex(u: User, flags?: Flags) {
  const sees = seesFor(u, flags);
  return GROUPS.flatMap((g) => g.articles.filter(sees).map((a) => ({ id: a.id, title: a.title, summary: a.summary, text: fold(`${a.title} ${a.summary} ${a.keywords ?? ''}`) })));
}

export function registerHjalp(app: Hono<AppEnv>, page: PageFn) {
  app.get('/hjalp', async (c) => {
    const u = c.get('user')!;
    const db = c.env.DB;
    const x: Ctx = {
      phone: (await getSetting(db, 'contact_phone', '')).trim(),
      email: (await getSetting(db, 'contact_email', 'flora@floragardyrkjustod.is')).trim() || 'flora@floragardyrkjustod.is',
      staffDomain: (c.env.STAFF_DOMAIN || '').trim(),
    };
    const sees = seesFor(u, await featureFlags(db));
    const groups = GROUPS.map((g) => ({ ...g, articles: g.articles.filter(sees) })).filter((g) => g.articles.length);
    const ids = new Set(groups.flatMap((g) => g.articles.map((a) => a.id)));
    const quick = QUICK.filter((q) => ids.has(q.id)).slice(0, 6);
    return page(c, 'Hjálp og leiðbeiningar', 'hjalp', (
      <>
        <h1>Hjálp og leiðbeiningar</h1>
        <p class="lead">Hér er útskýrt hvernig á að gera það helsta í vefumsjóninni, skref fyrir skref. Leitaðu að því sem þú ætlar að gera, t.d. „planta“, „opnunartími“ eða „mynd“.</p>
        <div class="toolbar filter-bar help-search" role="search">
          <div class="fb-field"><label for="hjalp-leit">Leita í leiðbeiningum</label>
            <input id="hjalp-leit" type="search" placeholder="Hvað viltu gera?" autocomplete="off" data-help-search /></div>
        </div>
        {quick.length > 0 && (
          <ul class="help-quick" aria-label="Algengast">
            {quick.map((q) => <li><a href={`#${q.id}`}><Icon name={q.icon} /><span><strong>{q.title}</strong><small>{q.text}</small></span></a></li>)}
          </ul>
        )}
        <p class="muted" data-help-empty hidden>Ekkert fannst. Prófaðu annað orð, eða hafðu samband við stjórnanda vefsins <Contact x={x} />.</p>
        {groups.map((g) => (
          <section class="help-group" id={`hopur-${g.id}`}>
            <h2>{g.title}</h2>
            {g.intro && <p>{g.intro}</p>}
            {g.articles.map((a) => (
              <details class="help-item" id={a.id} data-keywords={a.keywords ?? ''}>
                <summary><span><strong>{a.title}</strong><small>{a.summary}</small></span><Icon name="chevronDown" /></summary>
                <div class="help-body">
                  {a.body(x)}
                  {a.open && <p class="help-open"><a class="btn small ghost" href={a.open.href}>{!isStaff(u) && a.open.clubLabel ? a.open.clubLabel : a.open.label}</a></p>}
                </div>
              </details>
            ))}
          </section>
        ))}
      </>
    ));
  });
}
