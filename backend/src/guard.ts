// Closed-world, FAIL-CLOSED currency guard for model-generated explanation text. Pure; no I/O.
// Defense in depth only: the deterministic engine owns the verdict. A wrongly rejected explanation only makes
// the app show its on-device template, so over-rejection is acceptable and preferred to a miss.
import { CURRENCY_SYMBOLS } from './shared/openai.mjs';
import { SUPPORTED_LOCALES } from './validate.ts';

// Active ISO 4217 codes (plus a few metals/crypto/legacy). Uppercase whole-token match always rejects (non-home).
const ISO_LIST = `AED AFN ALL AMD ANG AOA ARS AUD AWG AZN BAM BBD BDT BGN BHD BIF BMD BND BOB BRL BSD BTN BWP BYN BZD
CAD CDF CHF CLP CNY COP CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GNF GTQ GYD
HKD HNL HTG HUF IDR ILS INR IQD IRR ISK JMD JOD JPY KES KGS KHR KMF KPW KRW KWD KYD KZT LAK LBP LKR LRD LSL LYD
MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG
QAR RON RSD RUB RWF SAR SBD SCR SDG SEK SGD SHP SLE SLL SOS SRD SSP STN SVC SYP SZL THB TJS TMT TND TOP TRY TTD
TWD TZS UAH UGX USD UYU UZS VED VES VND VUV WST XAF XCD XOF XPF YER ZAR ZMW ZWG ZWL
XAU XAG XPT XPD XDR XBT BTC ETH RMB CNH HRK RUR BYR MRO STD VEF DEM FRF ITL ESP`;
const ISO_CODES = new Set(ISO_LIST.split(/\s+/));
// Codes that are also ordinary words in some supported language: lowercase/mixed-case only counts near a number.
const AMBIGUOUS_CODES = new Set([
  'ALL', 'TRY', 'MAD', 'PEN', 'COP', 'GEL', 'TOP', 'CUP', 'SOS', 'MOP', 'BAM', 'DOP', 'ANG', 'ILS', 'MUR', 'BOB',
  'LAK', 'RON', 'RUB', 'ARS', 'GIP', 'PAB', 'ETB', 'BIF', 'KID', 'LSL', 'SHP', 'SCR', 'MWK', 'ERN', 'AWG',
]);

// word -> home currencies that own it. Words with no owner are foreign for every home currency.
const WORD_OWNERS: Record<string, string[]> = {
  // EUR
  euro: ['EUR'], euros: ['EUR'], 'يورو': ['EUR'], 'यूरो': ['EUR'], 'ইউরো': ['EUR'], '欧元': ['EUR'], '歐元': ['EUR'],
  '欧分': ['EUR'], '歐分': ['EUR'],
  // USD
  dollar: ['USD'], dollars: ['USD'], buck: ['USD'], bucks: ['USD'],
  'dólar': ['USD'], 'dólares': ['USD'], dolar: ['USD'], dolares: ['USD'], 'डॉलर': ['USD'], 'डालर': ['USD'],
  'ডলার': ['USD'], 'دولار': ['USD'], '美元': ['USD'], '美金': ['USD'], '美分': ['USD'],
  // GBP
  pound: ['GBP'], pounds: ['GBP'], sterling: ['GBP'], quid: ['GBP'], livre: ['GBP'], livres: ['GBP'],
  libra: ['GBP'], libras: ['GBP'], penny: ['GBP'], pence: ['GBP'], pennies: ['GBP'], penique: ['GBP'], peniques: ['GBP'],
  '英镑': ['GBP'], '英鎊': ['GBP'], 'पाउंड': ['GBP'], 'पाउण्ड': ['GBP'], 'पाउन्ड': ['GBP'], 'पौंड': ['GBP'],
  'পাউন্ড': ['GBP'], '便士': ['GBP'], 'पेंस': ['GBP'], 'পেন্স': ['GBP'], 'بنس': ['GBP'],
  // minor units shared by EUR and USD
  cent: ['EUR', 'USD'], cents: ['EUR', 'USD'], centime: ['EUR', 'USD'], centimes: ['EUR', 'USD'],
  'céntimo': ['EUR'], 'céntimos': ['EUR'], centimo: ['EUR'], centimos: ['EUR'],
  centavo: ['USD'], centavos: ['USD'],
  'सेंट': ['EUR', 'USD'], 'সেন্ট': ['EUR', 'USD'], 'سنت': ['EUR', 'USD'], 'سنتات': ['EUR', 'USD'],
};
const FOREIGN_WORDS = [
  'yen', 'yens', 'yenes', 'yuan', 'yuans', 'yuanes', 'renminbi', 'rupee', 'rupees', 'roupie', 'roupies', 'rupia', 'rupias',
  'rupie', 'rupien', 'rand', 'rands', 'peso', 'pesos', 'franc', 'francs', 'franco', 'francos', 'frank', 'franken',
  'krona', 'kronas', 'krone', 'kronor', 'kroner', 'kronen', 'couronne', 'couronnes', 'corona', 'coronas', 'corone',
  'zloty', 'zlotys', 'zlotych', 'zloté', 'złoty', 'złotych', 'złote', 'lira', 'lire', 'lires', 'liras', 'lyra',
  'real', 'reals', 'reais', 'réal', 'reales', 'ruble', 'rubles', 'rouble', 'roubles', 'rublo', 'rublos',
  'won', 'wons', 'dinar', 'dinars', 'dinares', 'dirham', 'dirhams', 'dirhem', 'dírham', 'dírhams', 'riyal', 'riyals',
  'riyales', 'rial', 'rials', 'riales', 'shekel', 'shekels', 'sheqel', 'séquel', 'siclo', 'siclos', 'baht', 'bahts',
  'ringgit', 'rupiah', 'dong', 'dongs', 'forint', 'forints', 'koruna', 'koruny', 'korun', 'lev', 'leva', 'leu', 'lei',
  'hryvnia', 'hryvnias', 'taka', 'takas', 'naira', 'nairas', 'cedi', 'cedis', 'shilling', 'shillings', 'chelin', 'chelines',
  'schilling', 'kwacha', 'pfund', 'bitcoin', 'bitcoins', 'ether', 'ethereum', 'usdt', 'usdc', 'kuna', 'lek', 'leke',
  'tenge', 'quetzal', 'quetzales', 'colón', 'colon', 'colones', 'boliviano', 'bolivianos', 'bolívar', 'bolivar',
  'guaraní', 'guarani', 'lempira', 'lempiras', 'córdoba', 'cordoba', 'balboa', 'balboas', 'gourde', 'gourdes',
  'peseta', 'pesetas', 'escudo', 'escudos', 'drachma', 'drachmes', 'dracma', 'dracmas', 'guilder', 'gulden',
  'dram', 'afghani', 'kyat', 'riel', 'ngultrum', 'loti', 'pataca', 'patacas', 'pula', 'kip', 'metical', 'meticais',
  'kwanza', 'kwanzas', 'birr', 'ouguiya', 'tugrik', 'tögrög', 'denar', 'denari', 'manat', 'manats', 'somoni',
  'sol', 'soles', 'groschen', 'kopek', 'kopeks', 'kopeck', 'copeck', 'paisa', 'paise', 'fils',
  '円', '日元', '日圓', '日币', '人民币', '人民幣', '元', '块', '塊', '圆', '圓', '卢比', '盧比', '韩元', '韓元',
  '港元', '港币', '港幣', '加元', '澳元', '新元', '台币', '台幣', '法郎', '卢布', '盧布', '比索', '泰铢', '铢', '鎊', '镑',
  '里亚尔', '迪拉姆', '第纳尔', '林吉特', '兰特', '克朗', '先令', '里拉', '雷亚尔', '比特币', '比特幣',
  'रुपये', 'रुपया', 'रुपए', 'रूपये', 'रुपयों', 'येन', 'युआन', 'फ्रैंक', 'रियाल', 'दिरहम', 'दीनार', 'दिनार', 'पेसो', 'रूबल',
  'শেকেল', 'রিয়াল', 'টাকা', 'রুপি', 'রুপী', 'ইয়েন', 'ফ্র্যাঙ্ক', 'ইউয়ান', 'দিরহাম', 'দিনার', 'পেসো', 'রুবল',
  'روبية', 'روبيات', 'ريال', 'ريالات', 'درهم', 'دراهم', 'دينار', 'دنانير', 'جنيه', 'جنيهات', 'فرنك', 'فرنكات', 'يوان',
  'ين', 'وون', 'ليرة', 'ليرات', 'شيكل', 'شيكلات', 'كرونة', 'بيزو', 'روبل', 'رينجيت', 'بيتكوين', 'باوند',
  '원', 'kč', 'zł',
];
const WORDS: Array<[string, string[]]> = [
  ...Object.entries(WORD_OWNERS),
  ...FOREIGN_WORDS.map((w): [string, string[]] => [w, []]),
];

const NUMBER_WORDS = new Set(`zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen
sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred thousand million billion
dozen half
zero un une deux trois quatre cinq six sept huit neuf dix onze douze treize quatorze quinze seize vingt trente quarante
cinquante soixante septante huitante octante nonante cent mille milliard millions milliards
cero uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciseis diecisiete dieciocho
diecinueve veinte veintiun veintiuno veintiuna veintidos veintitres veinticuatro veinticinco veintiseis veintisiete
veintiocho veintinueve treinta cuarenta cincuenta sesenta setenta ochenta noventa cien ciento doscientos trescientos
cuatrocientos quinientos seiscientos setecientos ochocientos novecientos mil millon medio media
एक दो तीन चार पांच पाँच छह छः सात आठ नौ दस ग्यारह बारह तेरह चौदह पंद्रह सोलह सत्रह अठारह उन्नीस बीस इक्कीस तीस चालीस पचास
साठ सत्तर अस्सी नब्बे सौ हज़ार हजार लाख करोड़
এক দুই তিন চার পাঁচ ছয় সাত আট নয় দশ এগারো বারো তেরো চৌদ্দ পনেরো ষোলো সতেরো আঠারো উনিশ কুড়ি বিশ ত্রিশ চল্লিশ পঞ্চাশ ষাট সত্তর আশি
নব্বই শত একশ হাজার লাখ কোটি
واحد اثنان اثنين ثلاثة ثلاث أربعة اربعة أربع خمسة خمس ستة ست سبعة سبع ثمانية ثمان تسعة تسع عشرة عشر عشرون ثلاثون أربعون
اربعون خمسون ستون سبعون ثمانون تسعون مئة مائة ألف الف مليون
零 〇 一 二 三 四 五 六 七 八 九 十 百 千 万 萬 亿 億 两 兩 半`.split(/\s+/));

// Words allowed near an owned (home) currency word. Anything else alphabetic there is a qualifier.
const FUNCTION_WORDS = new Set(`the an of your my our their its this that these those every each per few more some many less
extra only just another and or to than about exactly roughly approximately around nearly almost over under above below
with by for in is are was were be at from on as it so up out off a total spent spend spending cost costs pay paid budget
limit left remaining within plus minus past between into got has have had but not no if then now still also both you
youre re s ll ve d t i we they he she which what who how when while that's there here day days week weeks month months
today purchase purchases buy bought bit well fine ok good great okay on track safe low high lot lots enough
de du des la le les un una el los las y et ou o en à a au aux par pour por para sur sobre con sin sus su tu ton ta tes
votre vos vous tu avez as ha han est es son sont soit ce cet cette ces ca ça que qui qué quien plus moins mas más menos
reste restan quedan queda dentro hors encore deja déjà ya aun aún tout toute todo toda unos unas environ casi
presque fue fueron era eran short presupuesto prevu prévu budget gastado depense dépensé gaste gastaste depensé a l
है हैं का की के में से को और ने था पर
এবং এর হল হলো ছিল আপনার মোট
في من على و هو هي إلى الى ان أن بعد
了 的 是 约 約 共 总 總 花 用 在 比 还 還 有 剩 余 餘 超 出 过 過 以 内 內 之 和 与 與 或 只 仅 僅 多 少 你 您 我 够 夠`.split(/\s+/));

const HOME_QUALIFIERS: Record<string, string[]> = {
  EUR: [],
  USD: ['us', 'american', 'americain', 'americains', 'americaine', 'americaines', 'estadounidense', 'estadounidenses'],
  GBP: ['pound', 'pounds', 'british', 'uk', 'sterling', 'britannique', 'britanniques', 'britanica', 'britanicas',
    'britanico', 'britanicos', 'esterlina', 'esterlinas'],
};

const SUPPORTED = new Set<string>(SUPPORTED_LOCALES);
const MAX_GAP = 3;
const NON_LATIN = /[^\u0000-\u024F]/;
const strip = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const HAN = /^\p{Script=Han}$/u;
const SCRIPTS = ['Latin', 'Cyrillic', 'Greek', 'Armenian', 'Hebrew', 'Arabic', 'Devanagari', 'Bengali', 'Han', 'Hiragana',
  'Katakana', 'Hangul', 'Thai', 'Georgian', 'Cherokee', 'Coptic'] as const;
const SCRIPT_RES = SCRIPTS.map((s) => [s, new RegExp(`^\\p{Script=${s}}$`, 'u')] as const);
const OK_SCRIPTS = new Set(['Latin', 'Arabic', 'Devanagari', 'Bengali', 'Han']);

const LATIN_WORDS = new Map<string, string[]>();
const OTHER_WORDS: Array<[string, string[]]> = [];
for (const [w, owners] of WORDS) {
  if (NON_LATIN.test(w)) OTHER_WORDS.push([w, owners]);
  else LATIN_WORDS.set(strip(w), owners);
}
const LATIN_NUMS = new Set([...NUMBER_WORDS].filter((w) => !NON_LATIN.test(w)).map(strip));
const FN_STRIPPED = new Set([...FUNCTION_WORDS].map((w) => (NON_LATIN.test(w) ? w : strip(w))));

interface Tok { text: string; start: number; end: number; digit: boolean; num: boolean; }
interface Occ { owners: string[]; lo: number; hi: number; a: number; b: number; }

function tokenize(t: string): Tok[] {
  const out: Tok[] = [];
  const re = /\p{Nd}+(?:[.,]\p{Nd}+)*|\p{Script=Han}|(?:(?!\p{Script=Han})[\p{L}\p{M}])+/gu;
  for (const m of t.matchAll(re)) {
    const text = m[0];
    const digit = /^\p{Nd}/u.test(text);
    const key = NON_LATIN.test(text) ? text : strip(text);
    out.push({ text, start: m.index!, end: m.index! + text.length, digit, num: digit || NUMBER_WORDS.has(text) || LATIN_NUMS.has(key) });
  }
  return out;
}

function scriptsOf(token: string): Set<string> {
  const s = new Set<string>();
  for (const ch of token) {
    if (!/\p{L}/u.test(ch)) continue;
    const hit = SCRIPT_RES.find(([, re]) => re.test(ch));
    s.add(hit ? hit[0] : 'Other');
  }
  return s;
}

/**
 * True when `text` mentions no currency other than `home`. Fails closed.
 * `locale` is the request locale; for every supported locale, scripts outside Latin/Arabic/Devanagari/Bengali/Han
 * (Cyrillic, Greek, ...) are rejected outright. When omitted the same strict rule applies.
 */
export function explainTextAllowed(text: string, home: string, locale?: string): boolean {
  const homeSym = (CURRENCY_SYMBOLS as Record<string, string>)[home];
  if (!homeSym) return false;
  // 1-2. NFKC, then reject any format character (zero-width, bidi, soft hyphen, ...).
  const t = text.normalize('NFKC');
  if (/\p{Cf}/u.test(t)) return false;
  // 2b. Scripts: no token may mix scripts; unsupported-script letters (Cyrillic, Greek, ...) are rejected for
  // supported locales (and when no locale is given).
  const strictScripts = locale === undefined || SUPPORTED.has(locale);
  const toks = tokenize(t);
  for (const k of toks) {
    if (k.digit) continue;
    const sc = scriptsOf(k.text);
    if (sc.size > 1) return false;
    if (strictScripts) for (const s of sc) if (!OK_SCRIPTS.has(s)) return false;
  }
  // 3. Any currency symbol other than the home symbol.
  for (const ch of t.match(/\p{Sc}/gu) ?? []) if (ch !== homeSym) return false;
  // 4. Letters before '$' (prefix forms such as C$, A$, R$, "C $"), except 'US' when home is USD.
  for (const m of t.matchAll(/(\p{L}+)(\s*)\$/gu)) {
    const tok = m[1]!;
    const ok = tok === 'US' ? home === 'USD'
      : m[2] !== '' && tok !== tok.toUpperCase() && FN_STRIPPED.has(strip(tok));
    if (!ok) return false;
  }
  // 5. Any 3-letter token touching a digit (optional whitespace either side) unless it is the home ISO code.
  const homeLc = home.toLowerCase();
  const touching = [
    ...t.matchAll(/(?<![\p{L}\p{M}])(\p{L}{3})(?![\p{L}\p{M}])(?=\s*\p{Nd})/gu),
    ...t.matchAll(/(?<=\p{Nd}\s*)(?<![\p{L}\p{M}])(\p{L}{3})(?![\p{L}\p{M}])/gu),
  ];
  for (const m of touching) {
    const w = m[1]!.toLowerCase();
    if (w === homeLc || FN_STRIPPED.has(strip(w)) || LATIN_NUMS.has(strip(w))) continue; // plain words, never ISO codes
    return false;
  }

  // Normalise "U.S." / "U.K." so the dots do not split the qualifier token.
  const tn = t.replace(/(?<![\p{L}\p{M}])u\.\s?([sk])\b\.?/giu, (_m, c: string) => `u${c}`);
  const nt = tn === t ? toks : tokenize(tn);
  const tt = tn;

  // 6. Currency words (token-based for Latin-script words, substring-based otherwise), with token windows.
  const occs: Occ[] = [];
  nt.forEach((k, i) => {
    if (k.digit) return;
    const owners = LATIN_WORDS.get(strip(k.text));
    if (owners && !NON_LATIN.test(k.text)) occs.push({ owners, lo: i, hi: i, a: k.start, b: k.end });
  });
  for (const [w, owners] of OTHER_WORDS) {
    let from = 0;
    for (;;) {
      const a = tt.indexOf(w, from);
      if (a < 0) break;
      from = a + 1;
      const b = a + w.length;
      const idx = nt.map((k, i) => (k.end > a && k.start < b ? i : -1)).filter((i) => i >= 0);
      if (idx.length) occs.push({ owners, lo: idx[0]!, hi: idx[idx.length - 1]!, a, b });
    }
  }
  const owned = occs.filter((o) => o.owners.includes(home));
  const ownedTok = new Set<number>();
  for (const o of owned) for (let i = o.lo; i <= o.hi; i++) ownedTok.add(i);
  // Foreign words always fail (unless merely a fragment of an owned word, e.g. 元 in 美元).
  for (const o of occs) {
    if (o.owners.includes(home)) continue;
    if (!owned.some((p) => o.a >= p.a && o.b <= p.b)) return false;
  }
  // Home words fail when any alphabetic qualifier sits within 3 tokens before or after.
  const quals = new Set(HOME_QUALIFIERS[home] ?? []);
  for (const o of owned) {
    const around = [
      ...Array.from({ length: MAX_GAP }, (_v, n) => o.lo - 1 - n),
      ...Array.from({ length: MAX_GAP }, (_v, n) => o.hi + 1 + n),
    ];
    for (const i of around) {
      const k = nt[i];
      if (!k || k.digit || ownedTok.has(i)) continue;
      const key = NON_LATIN.test(k.text) ? k.text : strip(k.text);
      if (k.num || FN_STRIPPED.has(key) || quals.has(key) || key === homeLc) continue;
      return false;
    }
  }
  // 7. ISO codes. Upper-case whole token always fails. Lower/mixed case fails standalone unless the code is an
  // ordinary word, in which case it fails only within 3 tokens of a digit or number word.
  for (let i = 0; i < nt.length; i++) {
    const k = nt[i]!;
    if (k.digit || HAN.test(k.text)) continue;
    const up = k.text.toUpperCase();
    if (up === home || !ISO_CODES.has(up)) continue;
    if (k.text === up || !AMBIGUOUS_CODES.has(up)) return false;
    for (let j = Math.max(0, i - MAX_GAP); j <= Math.min(nt.length - 1, i + MAX_GAP); j++) if (j !== i && nt[j]!.num) return false;
  }
  return true;
}
