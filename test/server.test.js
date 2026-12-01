/* node test/server.test.js — reads the sample CSVs deterministically and checks the AI output guard */
const assert = require('assert'); const fs = require('fs'); const path = require('path');
const route = require('../server/v2.js')({ json() {}, readJson() {}, currentUser() {}, readJsonFile: (f, d) => d, writeJsonFile() {}, wsFile: x => x, DATA: '/tmp/cw-test', PUBLIC: '/tmp' });
const read = f => route.readCsvDoc(fs.readFileSync(path.join(__dirname, '..', 'samples', f), 'utf8'));
const inv = read('commercial-invoice.csv'), pl = read('packing-list.csv'), bl = read('bill-of-lading.csv');
assert.strictEqual(inv.qty, '1200'); assert.strictEqual(inv.incoterm, 'FOB Yantian'); assert.strictEqual(inv.hs, '8423.10.00'); assert.strictEqual(inv.origin, 'China');
assert.strictEqual(pl.qty, '1150'); assert.strictEqual(pl.cartons, '100'); assert.strictEqual(pl.weight, '594 kg');
assert.strictEqual(bl.hs, '8423.81'); assert.strictEqual(bl.weight, '580 KGS'); assert.strictEqual(bl.consignee, 'Importer LLC.');
const E = require('../public/engine.js');
const cmp = E.compareDocs({ inv, pl, bl });
assert.deepStrictEqual(cmp.mismatches.map(m => m.key).sort(), ['hs', 'qty', 'weight']);
const g = route.sanitizeDissect({ facts: [{ key: 'radio', value: true, evidence: 'Bluetooth', confidence: 90 }, { key: 'radio2', value: 1 }, { key: 'power', value: 'solar' }, { key: 'origin', value: 'cn' }, { key: 'transship', value: true }],
  headings: [{ code: '8423.10.0000', text: 'Household scales', why: 'x', confidence: 80 }, { code: 'abc' }] });
assert.deepStrictEqual(Object.keys(g.facts).sort(), ['origin', 'radio']); // unknown keys, disallowed values and shipment-layer facts are dropped
assert.strictEqual(g.facts.origin.value, 'CN'); assert.strictEqual(g.headings.length, 1); assert.strictEqual(g.headings[0].code, '8423.10'); // never more than 6 digits
console.log('server tests passed', { inv, pl, bl });
