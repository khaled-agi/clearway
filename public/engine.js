/* ClearWay engine — shared by the browser and the server.
 *
 * Three layers, the way customs law splits the work:
 *   account   — importer of record: numbers, bond / CARM security, power of attorney
 *   product   — what the goods ARE: interview answers (facts), tariff heading, certificates, rulings
 *   shipment  — what THIS shipment is: quantity, value, route, documents, samples/returns
 *
 * AI never decides a rule. It reads documents and descriptions and proposes FACTS (with evidence).
 * The deterministic rules below turn facts into requirements, exceptions and costs, so every result
 * can be traced to a fact and a rule. Tariff headings are suggested at 6 digits; the full national code
 * is approved by a licensed broker (CBP ruling HQ H350722).
 *
 * Nothing here is legal advice. Rates and rule summaries must be confirmed against official sources.
 */
(function (root) {
'use strict';
const R = (typeof module !== 'undefined' && module.exports) ? require('./rules.js') : root;

const BRAND = 'ClearWay';

/* ------------------------------------------------------------------ countries */
const COUNTRIES = {
  CN: 'China', HK: 'Hong Kong', TW: 'Taiwan', VN: 'Vietnam', TH: 'Thailand', MY: 'Malaysia', ID: 'Indonesia', KH: 'Cambodia', BD: 'Bangladesh',
  IN: 'India', PK: 'Pakistan', LK: 'Sri Lanka', JP: 'Japan', KR: 'South Korea', SG: 'Singapore', PH: 'Philippines', TR: 'Türkiye', MX: 'Mexico',
  US: 'United States', CA: 'Canada', GB: 'United Kingdom', DE: 'Germany', FR: 'France', IT: 'Italy', ES: 'Spain', NL: 'Netherlands', PL: 'Poland',
  PT: 'Portugal', AU: 'Australia', NZ: 'New Zealand', CL: 'Chile', PE: 'Peru', CO: 'Colombia', BR: 'Brazil', IL: 'Israel', AE: 'United Arab Emirates',
};
const EU = ['AT','BE','BG','HR','CY','CZ','DK','EE','FI','FR','DE','GR','HU','IE','IT','LV','LT','LU','MT','NL','PL','PT','RO','SK','SI','ES','SE'];
/* Simplified partner lists for a FIRST look. The broker confirms the agreement, the rule of origin and the proof. */
const AGREEMENTS = {
  CA: [
    { name: 'CUSMA', partners: ['US', 'MX'] },
    { name: 'CPTPP', partners: ['AU', 'BN', 'CL', 'JP', 'MY', 'MX', 'NZ', 'PE', 'SG', 'VN', 'GB'] },
    { name: 'CETA', partners: EU },
    { name: 'Canada–UK TCA', partners: ['GB'] },
    { name: 'Canada–Korea FTA', partners: ['KR'] },
    { name: 'Canada–Chile / Colombia / Peru / Israel FTAs', partners: ['CL', 'CO', 'PE', 'IL'] },
  ],
  US: [
    { name: 'USMCA', partners: ['CA', 'MX'] },
    { name: 'KORUS', partners: ['KR'] },
    { name: 'US FTAs (Australia, Singapore, Chile, Israel, Peru, Colombia…)', partners: ['AU', 'SG', 'CL', 'IL', 'PE', 'CO'] },
  ],
};

/* ------------------------------------------------------------------ question bank
 * layer:    product (asked once per product) · supplier (once per factory) · shipment (every shipment)
 * audience: who is best placed to answer — client (importer), factory, broker
 * sets:     the fact key the answer writes
 * askIf:    only ask when it can change something
 * options:  [value, label EN, label 中文]
 */
const YN = [[true, 'Yes', '是'], [false, 'No', '否'], ['unsure', 'Not sure', '不确定']];
const QUESTIONS = [
  { id: 'electrical', layer: 'product', audience: 'client', sets: 'electrical', options: YN,
    en: 'Does it plug in, or have any electronics or a display?', zh: '产品是否需要插电，或带有任何电子元件或显示屏？' },
  { id: 'power', layer: 'product', audience: 'factory', sets: 'power', askIf: f => f.electrical === true,
    options: [['mains', 'Plugs into the wall', '插电使用'], ['usb', 'USB / adapter', 'USB / 适配器'], ['batteries', 'Replaceable batteries', '可更换电池'], ['rechargeable', 'Built-in rechargeable battery', '内置充电电池']],
    en: 'How is it powered?', zh: '产品如何供电？' },
  { id: 'batteryType', layer: 'product', audience: 'factory', sets: 'batteryType', askIf: f => f.power === 'batteries' || f.power === 'rechargeable' || f.battery === true,
    options: [['lithium-ion', 'Lithium-ion (rechargeable)', '锂离子电池（可充电）'], ['lithium-metal', 'Lithium metal / coin cell', '锂金属 / 纽扣电池'], ['alkaline', 'Alkaline (AA, AAA…)', '碱性电池（AA、AAA 等）'], ['nimh', 'NiMH', '镍氢电池'], ['none', 'Shipped without batteries', '不含电池发货']],
    en: 'What kind of batteries, and are they shipped inside or with it?', zh: '使用哪种电池？电池是否随产品一起发货？' },
  { id: 'radio', layer: 'product', audience: 'client', sets: 'radio', askIf: f => f.electrical === true, options: YN,
    en: 'Does it connect wirelessly (Bluetooth, Wi-Fi, cellular, remote control)?', zh: '产品是否有无线连接（蓝牙、Wi-Fi、蜂窝网络、遥控）？' },
  { id: 'standalone', layer: 'product', audience: 'factory', sets: 'standalone', askIf: f => f.radio === true, options: YN,
    en: 'Without the app or phone, does it still do its main job on its own?', zh: '不使用手机或应用程序时，产品能否独立完成其主要功能？' },
  { id: 'children', layer: 'product', audience: 'client', sets: 'children', options: YN,
    en: 'Is it designed or marketed for children under 12?', zh: '产品是否为12岁以下儿童设计或面向儿童销售？' },
  { id: 'foodContact', layer: 'product', audience: 'client', sets: 'foodContact', askIf: f => f.food !== true, options: YN,
    en: 'Does any part touch food or drink when used?', zh: '使用时产品的任何部分是否会接触食物或饮料？' },
  { id: 'cosmetic', layer: 'product', audience: 'client', sets: 'cosmetic', askIf: f => f.electrical !== true, options: YN,
    en: 'Is it applied to skin, hair or the body?', zh: '产品是否用于皮肤、头发或身体？' },
  { id: 'textile', layer: 'product', audience: 'client', sets: 'textile', askIf: f => f.electrical !== true && f.food !== true, options: YN,
    en: 'Is it mainly fabric, clothing, bedding or footwear?', zh: '产品主要是布料、服装、床上用品或鞋类吗？' },
  { id: 'fibre', layer: 'product', audience: 'factory', sets: 'fibre', askIf: f => f.textile === true, text: true,
    en: 'What is the fibre content (for example 80% cotton, 20% polyester)?', zh: '纤维成分是什么（例如 80% 棉、20% 涤纶）？' },
  { id: 'food', layer: 'product', audience: 'client', sets: 'food', askIf: f => f.electrical !== true && f.textile !== true, options: YN,
    en: 'Is it something people or animals eat, drink or take as a supplement?', zh: '产品是否为人或动物食用、饮用或作为补充剂服用的物品？' },
  { id: 'foodKind', layer: 'product', audience: 'client', sets: 'foodKind', askIf: f => f.food === true,
    options: [['packaged', 'Packaged food for retail', '零售包装食品'], ['raw', 'Raw agricultural (grain, beans, seeds)', '农产品原料（谷物、豆类、种子）'], ['supplement', 'Supplement / natural health product', '保健品 / 天然健康产品'], ['feed', 'Animal feed or pet food', '动物饲料或宠物食品']],
    en: 'What kind of food product is it?', zh: '属于哪类食品？' },
  { id: 'organic', layer: 'product', audience: 'client', sets: 'organic', askIf: f => f.food === true, options: YN,
    en: 'Will it be labelled or sold as organic?', zh: '产品是否会标注或作为有机产品销售？' },
  { id: 'wood', layer: 'product', audience: 'factory', sets: 'wood', askIf: f => f.electrical !== true, options: YN,
    en: 'Is it made mainly of wood, bamboo, rattan or paper?', zh: '产品主要由木材、竹子、藤或纸制成吗？' },
  { id: 'chemical', layer: 'product', audience: 'factory', sets: 'chemical', options: YN,
    en: 'Does it contain fragrance, chemicals, or anything flammable?', zh: '产品是否含有香料、化学品或任何易燃物？' },
  { id: 'medical', layer: 'product', audience: 'client', sets: 'medical', options: YN,
    en: 'Does it make any health or medical claim on the packaging or listing?', zh: '包装或商品页面上是否有任何健康或医疗功效声明？' },
  { id: 'consumer', layer: 'product', audience: 'client', sets: 'consumer', options: YN,
    en: 'Will it be sold to consumers (retail, online store, marketplace)?', zh: '产品是否会面向消费者销售（零售、网店、电商平台）？' },
  { id: 'material', layer: 'product', audience: 'factory', sets: 'material', askIf: f => f.electrical !== true || f.consumer === false,
    options: [['steel', 'Steel or iron', '钢或铁'], ['aluminum', 'Aluminum', '铝'], ['plastic', 'Plastic or silicone', '塑料或硅胶'], ['glass', 'Glass or ceramic', '玻璃或陶瓷'], ['wood', 'Wood or bamboo', '木材或竹子'], ['textile', 'Fabric', '布料'], ['other', 'Something else', '其他']],
    en: 'What is the main material by weight?', zh: '按重量计，主要材料是什么？' },
  { id: 'vacuum', layer: 'product', audience: 'factory', sets: 'vacuum', askIf: f => /bottle|flask|tumbler/i.test(f._desc || ''), options: YN,
    en: 'Is it double-walled and vacuum-insulated?', zh: '是否为双层真空保温结构？' },
  /* supplier layer: origin follows the factory, not the SKU */
  { id: 'origin', layer: 'supplier', audience: 'factory', sets: 'origin', select: 'country',
    en: 'In which country is it made (where the last substantial work happens)?', zh: '产品在哪个国家生产（最后一道实质性加工在哪里完成）？' },
  { id: 'partsAbroad', layer: 'supplier', audience: 'factory', sets: 'partsAbroad', options: YN,
    en: 'Are any major parts made in a different country?', zh: '是否有主要零部件在其他国家生产？' },
  /* shipment layer: asked every time */
  { id: 'transship', layer: 'shipment', audience: 'client', sets: 'transship', options: YN,
    en: 'Will it pass through another country before it arrives?', zh: '货物到达前是否会经过其他国家中转？' },
  { id: 'special', layer: 'shipment', audience: 'client', sets: 'special',
    options: [['none', 'No, regular goods for sale', '否，正常销售货物'], ['samples', 'Includes free samples', '包含免费样品'], ['returned', 'Returned goods / repairs', '退货 / 维修件'], ['temporary', 'Temporary (trade show, testing)', '临时进口（展会、测试）']],
    en: 'Is any of this shipment samples, returns, repairs or temporary?', zh: '本批货物中是否有样品、退货、维修件或临时进口物品？' },
];
const Q = Object.fromEntries(QUESTIONS.map(q => [q.id, q]));

/* facts → the attribute set the requirements catalog (rules.js) keys off */
function attrsFromFacts(f) {
  const a = {};
  const on = k => f[k] === true;
  ['electrical', 'radio', 'children', 'foodContact', 'cosmetic', 'textile', 'wood', 'chemical', 'medical', 'organic'].forEach(k => { if (on(k)) a[k] = true; });
  if (f.power === 'batteries' || f.power === 'rechargeable' || (f.batteryType && f.batteryType !== 'none')) a.battery = true;
  if (on('food')) {
    a.food = true;
    if (f.foodKind === 'raw') a.plant = true;
    if (f.foodKind === 'supplement') a.supplement = true;
    if (f.foodKind === 'feed') a.feed = true; else a.humanFood = true;
  }
  if (f.consumer !== false) a.consumer = true;
  return a;
}

/* keyword facts from a description — the no-model fallback, always labelled low confidence */
function factsFromDescription(desc) {
  const d = R.deriveAttrs(desc || '');
  const out = {};
  const put = (k, v, why) => { out[k] = { value: v, source: 'keywords', confidence: 40, evidence: why }; };
  ['electrical', 'radio', 'children', 'foodContact', 'cosmetic', 'textile', 'wood', 'chemical', 'medical', 'food'].forEach(k => { if (d[k]) put(k, true, `Description mentions it ("${(desc || '').slice(0, 60)}")`); });
  if (d.battery) put('power', 'batteries', 'Description mentions batteries');
  if (d.consumer === false) put('consumer', false, 'Description suggests industrial or bulk goods');
  return out;
}

/* ------------------------------------------------------------------ headings
 * Candidate 6-digit headings with the facts that decide between them.
 * status(f): 'likely' | 'open' | 'ruled-out'
 */
const HEADINGS = [
  { match: /scale/i, candidates: [
    { code: '8423.10', text: 'Personal and household weighing machines', why: 'Main function is weighing (Section XVI, Note 3); Bluetooth does not change the heading.', status: f => f.consumer === false ? 'ruled-out' : f.standalone === false ? 'open' : 'likely', asks: ['standalone', 'consumer'] },
    { code: '8517.62', text: 'Apparatus for transmission or reception of data', why: 'Only if the phone link is the main function.', status: f => f.standalone === false ? 'likely' : f.standalone === true ? 'ruled-out' : 'open', asks: ['standalone'] },
    { code: '8423.81', text: 'Other weighing machinery, up to 30 kg', why: 'For commercial or industrial scales.', status: f => f.consumer === false ? 'likely' : f.consumer === true ? 'ruled-out' : 'open', asks: ['consumer'] },
  ] },
  { match: /bottle|flask|tumbler/i, candidates: [
    { code: '9617.00', text: 'Vacuum flasks and other vacuum vessels', why: 'Double-walled vacuum-insulated vessels.', status: f => f.vacuum === true ? 'likely' : f.vacuum === false ? 'ruled-out' : 'open', asks: ['vacuum'] },
    { code: '7323.93', text: 'Table and kitchen articles of stainless steel', why: 'Single-walled stainless bottles.', status: f => f.vacuum === false && f.material === 'steel' ? 'likely' : f.vacuum === true || (f.material && f.material !== 'steel') ? 'ruled-out' : 'open', asks: ['vacuum', 'material'] },
    { code: '3924.10', text: 'Tableware and kitchenware of plastics', why: 'Plastic bottles.', status: f => f.material === 'plastic' ? 'likely' : f.material ? 'ruled-out' : 'open', asks: ['material'] },
  ] },
  { match: /puzzle|plush|stuffed|toy|blocks/i, candidates: [
    { code: '9503.00', text: 'Toys, puzzles and scale models', why: 'Chapter 95 covers toys and puzzles of all kinds.', status: f => f.children === false ? 'open' : 'likely', asks: ['children'] },
  ] },
  { match: /yoga|exercise|fitness mat/i, candidates: [
    { code: '9506.91', text: 'Articles for general physical exercise', why: 'Exercise mats are articles for physical exercise.', status: () => 'likely', asks: [] },
  ] },
  { match: /serum|cream|lotion|skin ?care/i, candidates: [
    { code: '3304.99', text: 'Other beauty or skin-care preparations', why: 'Skin-care preparations other than medicaments.', status: f => f.medical === true ? 'open' : 'likely', asks: ['medical'] },
    { code: '3004.90', text: 'Medicaments', why: 'Only if it is a drug (therapeutic claim and dosage).', status: f => f.medical === true ? 'open' : 'ruled-out', asks: ['medical'] },
  ] },
  { match: /candle/i, candidates: [
    { code: '3406.00', text: 'Candles, tapers and the like', why: 'Fragrance does not move a candle out of 3406.', status: () => 'likely', asks: [] },
  ] },
  { match: /lamp|light/i, candidates: [
    { code: '9405.21', text: 'Electric table, desk or bedside lamps for LED', why: 'LED desk and table lamps.', status: f => f.electrical === false ? 'ruled-out' : 'likely', asks: ['electrical'] },
  ] },
  { match: /mushroom/i, candidates: [
    { code: '0712.39', text: 'Dried mushrooms (other than listed species)', why: 'Dried vegetables of heading 0712.', status: () => 'likely', asks: [] },
  ] },
  { match: /t-?shirt|tee\b/i, candidates: [
    { code: '6109.10', text: 'T-shirts, knitted, of cotton', why: 'Knitted cotton tops.', status: f => f.fibre && !/cotton/i.test(f.fibre) ? 'ruled-out' : 'likely', asks: ['fibre'] },
    { code: '6109.90', text: 'T-shirts, knitted, of other textile materials', why: 'If cotton is not the main fibre.', status: f => f.fibre && !/cotton/i.test(f.fibre) ? 'likely' : 'open', asks: ['fibre'] },
  ] },
];
function headingCandidates(product) {
  const f = factValues(product);
  const desc = product.desc || product.name || '';
  const set = HEADINGS.find(h => h.match.test(desc));
  const ai = (product.aiHeadings || []).map(h => ({ code: h.code, text: h.text, why: h.why, status: 'suggested', source: 'ai', confidence: h.confidence }));
  if (!set) return ai;
  return set.candidates.map(c => ({ code: c.code, text: c.text, why: c.why, status: c.status(f), asks: c.asks, source: 'rules' }))
    .concat(ai.filter(a => !set.candidates.some(c => c.code === a.code)));
}

/* ------------------------------------------------------------------ facts helpers */
/* product.facts = { key: { value, source, confidence, evidence, by, at, confirmed } } */
function factValues(product, shipment, supplier) {
  const v = { _desc: (product && (product.desc || product.name)) || '' };
  const take = o => Object.entries(o || {}).forEach(([k, x]) => { if (x && x.value !== undefined && x.value !== 'unsure') v[k] = x.value; });
  take(product && product.facts);
  take(supplier && supplier.facts);
  take(shipment && shipment.facts);
  return v;
}

/* which question to ask next, and why */
function interview(product, opts) {
  opts = opts || {};
  const dest = opts.dest || 'CA';
  const f = factValues(product, opts.shipment, opts.supplier);
  const facts = Object.assign({}, product.facts, opts.supplier && opts.supplier.facts, opts.shipment && opts.shipment.facts);
  const heads = headingCandidates(product);
  const openHeadingAsks = new Set(heads.filter(h => h.status === 'open').flatMap(h => h.asks || []));
  const items = QUESTIONS.filter(q => !q.askIf || q.askIf(f)).map(q => {
    const fact = facts[q.sets];
    const answered = !!(fact && fact.value !== undefined && fact.value !== null && fact.value !== '');
    const needsConfirm = answered && (fact.value === 'unsure' || ((fact.source === 'ai' || fact.source === 'keywords' || fact.source === 'documents') && !fact.confirmed));
    const decides = decidesFor(q, dest, f, openHeadingAsks);
    const weight = (openHeadingAsks.has(q.sets) ? 10 : 0) + Math.min(decides.rules.length, 5) + (q.layer === 'shipment' ? 1 : 0);
    return { ...q, askIf: undefined, answered, needsConfirm, fact: fact || null, decides, weight };
  });
  const open = items.filter(i => !i.answered).sort((a, b) => b.weight - a.weight);
  const confirm = items.filter(i => i.needsConfirm);
  return {
    items, open, confirm, headings: heads,
    progress: { answered: items.filter(i => i.answered).length, total: items.length },
    next: open[0] || confirm[0] || null,
  };
}
/* "why we ask": the rules and headings an answer can switch on or off */
function decidesFor(q, dest, f, openHeadingAsks) {
  const keyMap = { power: 'battery', batteryType: 'battery', foodKind: 'food', standalone: null, material: null, vacuum: null, origin: null, partsAbroad: null, transship: null, special: null, fibre: 'textile' };
  const attr = q.sets in keyMap ? keyMap[q.sets] : q.sets;
  const rules = attr ? R.CATALOG.filter(r => r.m.includes(dest) && r.when && r.when.includes(attr)).map(r => r.name) : [];
  const extra = {
    standalone: 'Which tariff heading applies',
    material: 'Steel and aluminum surtaxes and the heading',
    vacuum: 'Which tariff heading applies',
    batteryType: 'Whether lithium battery shipping rules apply',
    origin: 'Free trade preference, surtaxes and marking',
    partsAbroad: 'Whether the goods qualify as originating',
    transship: 'Value for duty and free trade preference (direct shipment)',
    special: 'Relief for samples, returns or temporary imports',
    fibre: 'Fibre labelling and the heading',
  }[q.sets];
  const why = [];
  if (openHeadingAsks.has(q.sets)) why.push('Which tariff heading applies');
  if (extra && !why.includes(extra)) why.push(extra);
  return { rules: rules.slice(0, 6), why };
}

/* ------------------------------------------------------------------ requirements on a lane */
const LITHIUM_ONLY = ['us-lithium', 'ca-battery', 'us-battery-dot'];
const MAINS_ONLY = ['ca-electrical', 'us-ul', 'eu-lvd-emc', 'uk-ukca-plug'];
// apply only to products on a regulated list: the broker confirms whether this one is listed
const LISTED_ONLY = ['ca-energy', 'us-energy', 'eu-erp', 'cn-energy'];
function requirements(product, lane) {
  lane = lane || {};
  const dest = lane.dest || 'CA';
  const f = factValues(product, lane.shipment, lane.supplier);
  const attrs = attrsFromFacts(f);
  const list = R.requirementsFor({ desc: '', attrs }, dest, lane.mode || 'Ocean');
  const certs = (product.certs || []);
  const nonLithium = f.batteryType && !/lithium/.test(f.batteryType); // alkaline, NiMH or shipped without batteries
  const batteryOnly = f.power === 'batteries';                          // no mains connection
  return list.filter(r => {
    if (nonLithium && LITHIUM_ONLY.includes(r.id)) return false;
    if (batteryOnly && MAINS_ONLY.includes(r.id)) return false;
    return true;
  }).map(r => {
    const held = certs.find(c => c.ruleId === r.id);
    const expired = held && held.expires && new Date(held.expires) < new Date();
    const soon = held && held.expires && !expired && (new Date(held.expires) - new Date()) < 30 * 864e5;
    // only certificates and test reports block a file when absent; labels, registrations and filings are confirmed by the broker
    const status = held ? (expired ? 'expired' : soon ? 'expires-soon' : 'on-file') : (r.kind === 'cert' && !LISTED_ONLY.includes(r.id)) ? 'missing' : 'to-confirm';
    return { id: r.id, name: r.name, plain: r.plain, agency: r.agency, owner: r.owner, link: r.link, kind: r.kind, because: r.because, status, cert: held || null };
  });
}

/* ------------------------------------------------------------------ origin / route / destination checks */
function laneChecks(product, lane) {
  const dest = lane.dest || 'CA';
  const f = factValues(product, lane.shipment, lane.supplier);
  const origin = f.origin || lane.origin || '';
  const out = [];
  const add = (id, title, detail, status, basis) => out.push({ id, title, detail, status, basis });
  if (!origin) add('origin', 'Country of origin unknown', 'Ask the factory where the last substantial work happens. Origin decides preference, surtaxes and marking.', 'open', 'origin');
  const ag = (AGREEMENTS[dest] || []).filter(a => a.partners.includes(origin));
  if (origin && dest !== origin) {
    if (ag.length) {
      const direct = f.transship === true ? ' It passes through another country, so it must stay under customs control there to keep the preference.' : '';
      add('fta', `May qualify for ${ag.map(a => a.name).join(' or ')}`, `Needs goods that meet the rule of origin for the heading and proof of origin from the exporter.${direct}`, 'check', 'origin + destination');
    } else add('fta', 'No free trade preference', `${COUNTRIES[origin] || origin} has no free trade agreement with ${COUNTRIES[dest] || dest} in this table, so the general (MFN) rate applies.`, 'no', 'origin + destination');
  }
  if (dest === 'CA' && origin === 'CN') {
    if (f.material === 'steel' || f.material === 'aluminum') add('ca-china-surtax', 'China surtax may apply (25%)', 'Canada applies a 25% surtax to listed steel and aluminum goods of Chinese origin. Check the heading against the China Surtax Order schedule.', 'warn', 'origin + material');
    else add('ca-china-surtax', 'China surtax does not apply', 'It covers listed steel and aluminum goods. The main material is not steel or aluminum.', 'ok', 'origin + material');
  }
  if (dest === 'US' && origin === 'CN') add('us-301', 'Check Section 301 for this heading', 'Chinese-origin goods may carry Section 301 duties depending on the HTS heading. Confirm the current list before filing.', 'warn', 'origin');
  if (dest === 'US' && (f.material === 'steel' || f.material === 'aluminum')) add('us-232', 'Check Section 232 (steel / aluminum)', 'Steel and aluminum articles and some derivatives carry Section 232 duties. Confirm whether this heading is covered.', 'warn', 'material');
  if (dest === 'US') add('us-deminimis', 'Every shipment needs an entry', 'The $800 de minimis exemption is suspended for all countries (CBP, June 24, 2026). Low-value shipments need an informal or formal entry.', 'info', 'destination');
  if (dest === 'CA') add('ca-vfd', 'Value for duty excludes freight after the place of direct shipment', 'Canada values goods where they begin their direct journey to Canada. Keep the freight invoice to support the deduction.', 'info', 'route');
  if (dest === 'CA') add('ca-gst', 'GST 5% at the border; provincial HST not collected on commercial goods', 'GST is charged on value for duty plus duty. A GST-registered importer can usually recover it. The provincial part of HST may need self-assessment.', 'info', 'destination');
  if (f.transship === true) add('transship', 'Goes through another country', 'Record the transit country and keep through bills of lading. It can affect the place of direct shipment and preference claims.', 'check', 'route');
  if (f.special && f.special !== 'none') add('relief', `Relief may apply for ${f.special} goods`, 'Samples, returned goods and temporary imports have specific relief provisions. The broker chooses the provision and the paperwork.', 'check', 'shipment');
  if (f.batteryType && /lithium/.test(f.batteryType)) add('dg', 'Lithium batteries are dangerous goods in transport', 'The forwarder needs the UN number and a test summary (UN 38.3).', 'warn', 'product');
  return out;
}

/* ------------------------------------------------------------------ landed cost
 * input: { dest, value, currency, fx, incoterm, freightIntl, freightInland, insurance, brokerFee,
 *          dutyRate (%), extraDutyRate (%), surtaxRate (%), mode, units, settings }
 */
function landedCost(i) {
  const fx = Number(i.fx) || 1, units = Number(i.units) || 1;
  const toLocal = n => (Number(n) || 0) * fx;
  const lines = [];
  const add = (label, amount, note) => { lines.push({ label, amount: round2(amount), note: note || '' }); return amount; };
  const goods = toLocal(i.value);
  const cifLike = /^(CIF|CIP|CFR|CPT|DAP|DDP|DPU)/i.test(i.incoterm || '');
  const intl = toLocal(i.freightIntl), inland = Number(i.freightInland) || 0, ins = toLocal(i.insurance), broker = Number(i.brokerFee) || 0;
  const rate = Number(i.dutyRate), extra = Number(i.extraDutyRate) || 0, sur = Number(i.surtaxRate) || 0;
  const rateKnown = i.dutyRate !== '' && i.dutyRate !== null && i.dutyRate !== undefined && !isNaN(rate);
  let base = goods;
  if (cifLike && intl) base = goods - intl - ins; // freight/insurance included in the price are deducted when proven
  let taxes = 0;
  add(i.dest === 'CA' ? 'Goods, value for duty' : 'Goods, dutiable value', base, cifLike ? 'International freight and insurance deducted from the invoice price' : '');
  const duty = rateKnown ? add(`Customs duty ${rate}%`, base * rate / 100) : (add('Customs duty (rate not set)', 0, 'Enter the rate for the approved code'), 0);
  const extraDuty = extra ? add(`Additional duties ${extra}%`, base * extra / 100) : 0;
  const surtax = sur ? add(`Surtax ${sur}%`, base * sur / 100) : 0;
  if (i.dest === 'CA') taxes = add('GST 5%', (base + duty + extraDuty + surtax) * 0.05, 'Usually recoverable for GST-registered importers');
  if (i.dest === 'US') {
    const s = i.settings || {};
    const min = Number(s.mpfMin) || 0, max = Number(s.mpfMax) || Infinity;
    const formal = base > 2500;
    if (formal) add('Merchandise processing fee 0.3464%', Math.min(max, Math.max(min, base * 0.003464)), 'Formal entry; minimum and maximum set in Settings');
    if ((i.mode || '') === 'Ocean') add('Harbor maintenance fee 0.125%', base * 0.00125, 'Ocean shipments');
  }
  if (intl && !cifLike) add('International freight', intl);
  if (ins && !cifLike) add('Insurance', ins);
  if (cifLike && intl) add('Freight and insurance (in price)', intl + ins);
  if (inland) add('Inland freight', inland);
  if (broker) add('Brokerage fee', broker);
  const total = lines.reduce((a, l) => a + l.amount, 0);
  return { lines, total: round2(total), perUnit: round2(total / units), perUnitExTax: round2((total - taxes) / units), recoverableTax: round2(taxes), rateKnown };
}
const round2 = n => Math.round((Number(n) || 0) * 100) / 100;

/* Canadian MFN rates we have confirmed for the demo headings. Everything else: the broker enters the rate. */
const KNOWN_RATES = { CA: { '8423.10.00.00': 6.5 } };

/* ------------------------------------------------------------------ document checks (shipment layer) */
function compareDocs(ex) {
  const docs = ['inv', 'pl', 'bl'].filter(k => ex && ex[k]);
  const rows = R.FIELDS.map(([k, label]) => {
    const vals = Object.fromEntries(docs.map(d => [d, (ex[d] && ex[d][k]) || '']));
    const present = Object.values(vals).filter(Boolean);
    const normed = new Set(present.map(v => k === 'hs' ? String(v).replace(/[^0-9]/g, '').slice(0, 6) : R.norm(numeric(k, v))));
    const mismatch = R.COMPARE.has(k) && present.length > 1 && normed.size > 1 && k !== 'desc';
    return { key: k, label, vals, mismatch, missing: !present.length };
  });
  return { docs, rows, mismatches: rows.filter(r => r.mismatch) };
}
function numeric(k, v) { if (k === 'qty' || k === 'cartons') return String(v).replace(/[^0-9.]/g, ''); if (k === 'weight') return String(v).replace(/[^0-9.]/g, ''); return v; }

/* ------------------------------------------------------------------ file status (inbox) */
function fileStatus(file, product, ctx) {
  ctx = ctx || {};
  if (file.exported) return { key: 'exported', label: 'Exported' };
  const docs = file.docs || {};
  const missingDocs = ['inv', 'pl', 'bl'].filter(k => !docs[k]);
  const cmp = compareDocs(file.ex || {});
  const reqs = product ? requirements(product, { dest: file.dest, mode: file.mode, shipment: file, supplier: ctx.supplier }) : [];
  const missingCerts = reqs.filter(r => r.status === 'missing' || r.status === 'expired');
  const iv = product ? interview(product, { dest: file.dest, shipment: file, supplier: ctx.supplier }) : { open: [] };
  const approved = product && product.approved && product.approved[file.dest];
  const blocking = iv.open.filter(q => approved ? q.layer === 'shipment' : true);
  if (missingDocs.length || blocking.length) return { key: 'waiting', label: 'Waiting on client', detail: missingDocs.length ? `${missingDocs.length} document${missingDocs.length > 1 ? 's' : ''} missing` : `${blocking.length} question${blocking.length > 1 ? 's' : ''} open` };
  if (cmp.mismatches.length || missingCerts.length) return { key: 'fix', label: 'Needs a fix', detail: [cmp.mismatches.length && `${cmp.mismatches.length} mismatch${cmp.mismatches.length > 1 ? 'es' : ''}`, missingCerts.length && `${missingCerts.length} certificate${missingCerts.length > 1 ? 's' : ''} missing`].filter(Boolean).join(' · ') };
  return { key: 'ready', label: 'Ready to review', detail: approved ? 'Matches the approved product record' : 'Needs classification approval' };
}

/* ------------------------------------------------------------------ fix request text (EN + 中文) */
function fixRequest(file, product, items) {
  const en = [`Hello, for shipment ${file.id} (${product ? product.name : 'your goods'}), please send:`].concat(items.map((t, n) => `${n + 1}. ${t.en}`)).join('\n');
  const zh = [`您好，关于货件 ${file.id}（${product ? product.name : '货物'}），请提供：`].concat(items.map((t, n) => `${n + 1}. ${t.zh}`)).join('\n');
  return { en, zh };
}

const api = { BRAND, COUNTRIES, AGREEMENTS, QUESTIONS, Q, attrsFromFacts, factsFromDescription, HEADINGS, headingCandidates, factValues, interview, requirements, laneChecks, landedCost, KNOWN_RATES, compareDocs, fileStatus, fixRequest };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.CW = api;
})(typeof window !== 'undefined' ? window : this);
