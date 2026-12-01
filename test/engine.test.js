/* node test/engine.test.js — no dependencies */
const assert = require('assert');
const E = require('../public/engine.js');
let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok', name); };

const scale = { name: 'Bluetooth kitchen scale', desc: 'Smart kitchen scale with LED display (Bluetooth)', facts: {} };

t('keyword facts from a description are low-confidence suggestions', () => {
  const f = E.factsFromDescription(scale.desc);
  assert.strictEqual(f.radio.value, true); assert.strictEqual(f.radio.source, 'keywords'); assert.ok(f.radio.confidence < 50);
});

t('interview asks heading-deciding questions first once radio is known', () => {
  const p = { ...scale, facts: { electrical: { value: true, source: 'client' }, radio: { value: true, source: 'client' } } };
  const iv = E.interview(p, { dest: 'CA' });
  const top = iv.open.slice(0, 2).map(q => q.id);
  assert.ok(top.includes('standalone'), top.join());
  assert.ok(iv.open.find(q => q.id === 'standalone').decides.why.includes('Which tariff heading applies'));
});

t('answering standalone=yes rules out 8517.62 and keeps 8423.10 likely', () => {
  const p = { ...scale, facts: { radio: { value: true }, standalone: { value: true }, consumer: { value: true } } };
  const h = E.headingCandidates(p);
  assert.strictEqual(h.find(x => x.code === '8423.10').status, 'likely');
  assert.strictEqual(h.find(x => x.code === '8517.62').status, 'ruled-out');
  assert.strictEqual(h.find(x => x.code === '8423.81').status, 'ruled-out');
});

t('alkaline batteries switch off lithium shipping rules; radio switches on ISED for Canada', () => {
  const p = { ...scale, facts: { electrical: { value: true }, radio: { value: true }, power: { value: 'batteries' }, batteryType: { value: 'alkaline' } } };
  const ca = E.requirements(p, { dest: 'CA' }).map(r => r.id);
  assert.ok(ca.includes('ca-ised'), 'ISED'); assert.ok(!ca.includes('us-lithium'));
  const us = E.requirements(p, { dest: 'US' }).map(r => r.id);
  assert.ok(us.includes('us-fcc')); assert.ok(!us.includes('us-lithium'));
  // battery-only: no lithium transport rules, no mains safety mark, no plant rules; energy rules only to confirm
  ['ca-battery', 'ca-electrical', 'ca-phyto', 'ca-cfia-airs'].forEach(id => assert.ok(!ca.includes(id), id));
  const energy = E.requirements(p, { dest: 'CA' }).find(r => r.id === 'ca-energy');
  assert.strictEqual(energy.status, 'to-confirm');
});

t('origin and material drive lane checks', () => {
  const p = { ...scale, facts: { material: { value: 'plastic' } } };
  const cn = E.laneChecks(p, { dest: 'CA', supplier: { facts: { origin: { value: 'CN' } } } });
  assert.strictEqual(cn.find(c => c.id === 'fta').status, 'no');
  assert.strictEqual(cn.find(c => c.id === 'ca-china-surtax').status, 'ok');
  const vn = E.laneChecks(p, { dest: 'CA', supplier: { facts: { origin: { value: 'VN' } } }, shipment: { facts: { transship: { value: true } } } });
  assert.ok(/CPTPP/.test(vn.find(c => c.id === 'fta').title)); assert.ok(/customs control/.test(vn.find(c => c.id === 'fta').detail));
  const steel = E.laneChecks({ ...scale, facts: { material: { value: 'steel' } } }, { dest: 'CA', origin: 'CN' });
  assert.strictEqual(steel.find(c => c.id === 'ca-china-surtax').status, 'warn');
});

t('Canada landed cost: duty on value for duty, GST on value plus duty', () => {
  const r = E.landedCost({ dest: 'CA', value: 11400, fx: 1.38, incoterm: 'FOB Shenzhen', dutyRate: 6.5, freightIntl: 2500, freightInland: 1150, brokerFee: 275, units: 1200 });
  const get = l => r.lines.find(x => x.label.startsWith(l)).amount;
  assert.strictEqual(get('Goods'), 15732); assert.strictEqual(get('Customs duty'), 1022.58); assert.strictEqual(get('GST'), 837.73);
});

t('US landed cost applies MPF bounds and HMF for ocean', () => {
  const r = E.landedCost({ dest: 'US', value: 100000, fx: 1, dutyRate: 0, mode: 'Ocean', settings: { mpfMin: 33.58, mpfMax: 651.5 } });
  assert.strictEqual(r.lines.find(l => l.label.startsWith('Merchandise')).amount, 346.4);
  assert.strictEqual(r.lines.find(l => l.label.startsWith('Harbor')).amount, 125);
});

t('document comparison flags quantity and 6-digit HS mismatches but not desc wording', () => {
  const c = E.compareDocs({ inv: { qty: '1200', hs: '8423.10.00', desc: 'Smart scale' }, pl: { qty: '1,150', hs: '8423.10', desc: 'Kitchen scale' }, bl: { hs: '8423.81' } });
  assert.deepStrictEqual(c.mismatches.map(m => m.key).sort(), ['hs', 'qty']);
});

console.log(`\n${n} tests passed`);
