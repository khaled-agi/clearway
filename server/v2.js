/* ClearWay v2 server routes: the AI layer, client links (portal) and deterministic CSV reading.
 *
 * AI's job here is narrow on purpose:
 *   1. READ documents and descriptions and propose FACTS with evidence (never rules, never final codes).
 *   2. Suggest up to three 6-digit HS subheadings with reasoning, for a licensed broker to approve.
 * Requirements, exceptions and costs come from public/engine.js, so every result traces to a fact + a rule.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const llm = require('./llm.js');
const E = require('../public/engine.js');

module.exports = function v2(ctx) {
  const { json, readJson, currentUser, readJsonFile, writeJsonFile, wsFile, DATA, PUBLIC } = ctx;
  const LINKS = path.join(DATA, 'links.json');
  const UPLOADS = path.join(DATA, 'uploads');

  /* ---------------------------------------------------------------- AI: dissect a product into facts */
  const DISSECT_SYSTEM = `You help a licensed customs broker understand a product before import. You read descriptions, spec sheets, invoices, packing lists, labels and photos.
Return FACTS only, each with a short evidence quote or observation from the material. Do not guess: if the material does not show it, leave it out.
Suggest at most three 6-digit HS subheadings (format 0000.00) with a one-sentence reason citing the heading text or section/chapter notes. Never give more than 6 digits — the broker sets the national code.
Respond with one JSON object and nothing else.`;

  function dissectPrompt(product, dest) {
    const qs = E.QUESTIONS.filter(q => q.layer !== 'shipment').map(q => {
      const allowed = q.options ? q.options.map(o => JSON.stringify(o[0])).join(' | ') : q.select === 'country' ? 'ISO-2 country code' : 'short text';
      return `- ${q.sets}: ${q.en} Allowed: ${allowed}`;
    }).join('\n');
    return `Product name: "${product.name || ''}"
Description: "${product.desc || ''}"
Destination market: ${dest}

Answer any of these questions that the material supports:
${qs}

Return exactly:
{"facts":[{"key":"<question key>","value":<allowed value>,"evidence":"<quote or observation, max 20 words>","confidence":0-100}],
 "headings":[{"code":"0000.00","text":"<heading description>","why":"<one sentence>","confidence":0-100}],
 "unclear":["what the broker should still ask, in plain words"]}`;
  }

  function sanitizeDissect(raw) {
    const allowed = Object.fromEntries(E.QUESTIONS.map(q => [q.sets, q]));
    const facts = {};
    for (const f of (raw && raw.facts) || []) {
      const q = allowed[f.key]; if (!q || q.layer === 'shipment') continue;
      let v = f.value;
      if (q.options && !q.options.some(o => o[0] === v)) continue;
      if (q.select === 'country') { v = String(v || '').toUpperCase().slice(0, 2); if (!/^[A-Z]{2}$/.test(v)) continue; }
      if (q.text) v = String(v || '').slice(0, 120);
      facts[f.key] = { value: v, source: 'ai', confidence: Math.max(5, Math.min(95, Number(f.confidence) || 50)), evidence: String(f.evidence || '').slice(0, 200) };
    }
    const headings = ((raw && raw.headings) || []).slice(0, 3).map(h => ({
      code: String(h.code || '').replace(/[^0-9.]/g, '').replace(/^(\d{4})\.?(\d{2}).*$/, '$1.$2'), // never more than 6 digits
      text: String(h.text || '').slice(0, 140), why: String(h.why || '').slice(0, 300), confidence: Math.max(5, Math.min(95, Number(h.confidence) || 50)),
    })).filter(h => /^\d{4}\.\d{2}$/.test(h.code));
    return { facts, headings, unclear: ((raw && raw.unclear) || []).slice(0, 5).map(String) };
  }

  async function dissect(req, res) {
    const b = (await readJson(req)) || {};
    const product = b.product || {}; const dest = b.dest || 'CA';
    const keyword = E.factsFromDescription(product.desc || product.name || '');
    if (!llm.enabled()) return json(res, 200, { mode: 'keywords', facts: keyword, headings: [], unclear: [], note: 'No model configured: facts come from keywords in the description and need confirming.' });
    const content = [];
    for (const f of (b.files || []).slice(0, 4)) { const blk = toBlock(f); if (blk) { content.push({ type: 'text', text: `--- ${f.name} ---` }); content.push(blk); } }
    content.push({ type: 'text', text: dissectPrompt(product, dest) });
    try {
      const out = await llm.complete({ system: DISSECT_SYSTEM, content, maxTokens: 1500, json: true });
      const parsed = extractJson(out.text);
      if (!parsed) throw new Error('unreadable model output');
      const clean = sanitizeDissect(parsed);
      return json(res, 200, { mode: 'ai', provider: out.provider, model: out.model, ...clean });
    } catch (e) {
      return json(res, 200, { mode: 'keywords', facts: keyword, headings: [], unclear: [], note: `Model unavailable (${e.message}); using description keywords.` });
    }
  }

  /* ---------------------------------------------------------------- deterministic CSV reading
   * Key,value rows plus an optional "Line,..." table — the format of samples/*.csv and many factory exports. */
  function readCsvDoc(text) {
    const rows = text.split(/\r?\n/).map(l => splitCsv(l)).filter(r => r.length && r.some(Boolean));
    const kv = {}; let head = null; const lines = []; let totals = null;
    for (const r of rows) {
      const k = (r[0] || '').trim().toLowerCase();
      if (k === 'line') { head = r.map(x => x.trim().toLowerCase()); continue; }
      if (head && /^\d+$/.test(k)) { lines.push(Object.fromEntries(head.map((h, i) => [h, (r[i] || '').trim()]))); continue; }
      if (head && k === 'totals') { totals = Object.fromEntries(head.map((h, i) => [h, (r[i] || '').trim()])); continue; }
      kv[k] = r.slice(1).join(',').trim();
    }
    const pick = (...keys) => { for (const k of keys) { if (kv[k]) return kv[k]; } return ''; };
    const col = (re) => { const h = head && head.find(x => re.test(x)); return h ? lines.reduce((a, l) => a + (parseFloat(String(l[h]).replace(/[^0-9.]/g, '')) || 0), 0) : 0; };
    const qty = (totals && totals[head.find(x => /total pcs|qty/.test(x))]) || (col(/qty|total pcs|quantity/) || '') + '';
    const lineDesc = lines.map(l => l.description).filter(Boolean).join('; ');
    return {
      desc: pick('description of goods', 'description') || lineDesc,
      qty: String(qty || '').replace(/[^0-9]/g, ''),
      cartons: (pick('total cartons', 'packages', 'cartons') || (totals && totals.cartons) || (col(/^cartons$/) || '') + '').replace(/[^0-9]/g, ''),
      weight: pick('gross weight') || (totals && totals['gross weight']) || '',
      value: pick('total') || '',
      incoterm: pick('incoterm', 'terms of sale'),
      consignee: pick('consignee', 'buyer'),
      origin: pick('country of origin', 'origin'),
      hs: pick('hs code') || (head && head.includes('hs code') ? lines.map(l => l['hs code']).filter(Boolean)[0] || '' : ''),
    };
  }
  function splitCsv(line) { const out = []; let cur = '', q = false; for (let i = 0; i < line.length; i++) { const c = line[i]; if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; } else if (c === '"') q = true; else if (c === ',') { out.push(cur); cur = ''; } else cur += c; } out.push(cur); return out; }
  const isCsv = f => /csv|text\/plain/.test(f.type || '') || /\.(csv|txt)$/i.test(f.name || '');

  /* extract one document: CSV deterministically, everything else with the model */
  async function extractDoc(slot, file, product, dest) {
    if (isCsv(file)) return { ex: readCsvDoc(Buffer.from(file.data, 'base64').toString('utf8')), source: 'csv' };
    if (!llm.enabled()) return { ex: null, source: 'none', note: 'No model configured: upload CSV, or set LLM_PROVIDER to read PDFs and photos.' };
    const names = { inv: 'COMMERCIAL INVOICE', pl: 'PACKING LIST', bl: 'BILL OF LADING / AIR WAYBILL', cert: 'CERTIFICATE / TEST REPORT' };
    const blk = toBlock(file); if (!blk) return { ex: null, source: 'none', note: `${file.name}: unsupported file type` };
    const prompt = `This is a ${names[slot] || 'shipping document'} for "${(product && product.name) || ''}" going to ${dest}. Extract: desc, qty (total units, digits only), cartons, weight (with unit), value (with currency), incoterm, consignee, origin, hs. Use "" when absent. Return JSON {"desc":"","qty":"","cartons":"","weight":"","value":"","incoterm":"","consignee":"","origin":"","hs":""}.`;
    try {
      const out = await llm.complete({ system: 'You read customs documents and return exact values as written. Never invent values. JSON only.', content: [blk, { type: 'text', text: prompt }], maxTokens: 600, json: true });
      const j = extractJson(out.text); if (!j) throw new Error('unreadable');
      return { ex: j, source: 'ai', model: out.model };
    } catch (e) { return { ex: null, source: 'none', note: `Could not read ${file.name}: ${e.message}` }; }
  }

  async function extract(req, res) {
    const b = (await readJson(req)) || {};
    if (!b.file || !b.file.data) return json(res, 400, { error: 'file required' });
    json(res, 200, await extractDoc(b.slot, b.file, b.product, b.dest || 'CA'));
  }

  /* ---------------------------------------------------------------- client links (portal) */
  const links = () => readJsonFile(LINKS, {});
  async function createLink(req, res) {
    const c = currentUser(req); if (!c) return json(res, 401, { error: 'Sign in to create client links.' });
    const b = (await readJson(req)) || {};
    if (!b.fileId || !['client', 'factory'].includes(b.audience)) return json(res, 400, { error: 'fileId and audience (client|factory) required' });
    const all = links();
    const existing = Object.entries(all).find(([, l]) => l.ws === c.user.workspaceId && l.fileId === b.fileId && l.audience === b.audience && !l.revoked);
    if (existing) return json(res, 200, { token: existing[0], url: `/c/${existing[0]}` });
    const token = crypto.randomBytes(18).toString('base64url');
    all[token] = { ws: c.user.workspaceId, fileId: b.fileId, audience: b.audience, at: Date.now(), by: c.user.email };
    writeJsonFile(LINKS, all);
    json(res, 200, { token, url: `/c/${token}` });
  }
  function resolve(token) {
    const l = links()[token]; if (!l || l.revoked) return null;
    const ws = readJsonFile(wsFile(l.ws), null); if (!ws || !ws.state) return null;
    const st = ws.state; const file = (st.files || []).find(f => f.id === l.fileId); if (!file) return null;
    const product = (st.products || []).find(p => p.id === file.productId) || null;
    const supplier = product && (product.suppliers || []).find(s => s.id === file.supplierId) || null;
    ws.portal = ws.portal || {}; const portal = ws.portal[file.id] = ws.portal[file.id] || { answers: {}, docs: {} };
    return { l, ws, st, file, product, supplier, portal };
  }
  /* overlay what the client already sent through the portal, so they see their own answers */
  function overlay(r) {
    const prod = JSON.parse(JSON.stringify(r.product || { facts: {} })); prod.facts = prod.facts || {};
    const sup = JSON.parse(JSON.stringify(r.supplier || { facts: {} })); sup.facts = sup.facts || {};
    const ship = JSON.parse(JSON.stringify(r.file)); ship.facts = ship.facts || {};
    for (const [qid, a] of Object.entries(r.portal.answers)) {
      const q = E.Q[qid]; if (!q) continue;
      const tgt = q.layer === 'product' ? prod.facts : q.layer === 'supplier' ? sup.facts : ship.facts;
      tgt[q.sets] = { value: a.value, source: a.by, at: a.at };
    }
    ship.docs = Object.assign({}, ship.docs, Object.fromEntries(Object.entries(r.portal.docs).map(([k, d]) => [k, { name: d.name, at: d.at, by: d.by }])));
    ship.ex = Object.assign({}, ship.ex, Object.fromEntries(Object.entries(r.portal.docs).filter(([, d]) => d.ex).map(([k, d]) => [k, d.ex])));
    return { prod, sup, ship };
  }
  function portalView(r) {
    const { prod, sup, ship } = overlay(r);
    const iv = E.interview(prod, { dest: ship.dest, shipment: ship, supplier: sup });
    const mine = q => r.l.audience === 'factory' ? q.audience === 'factory' : q.audience !== 'broker';
    const questions = iv.items.filter(mine).map(q => ({ id: q.id, layer: q.layer, en: q.en, zh: q.zh, options: q.options ? q.options.map(o => ({ value: o[0], en: o[1], zh: o[2] })) : null, select: q.select || null, text: !!q.text, answered: q.answered, value: q.fact ? q.fact.value : null, why: q.decides.why[0] || (q.decides.rules[0] ? `Decides: ${q.decides.rules[0]}` : '') }));
    const reqs = E.requirements(prod, { dest: ship.dest, mode: ship.mode, shipment: ship, supplier: sup }).filter(x => x.kind === 'cert' && (r.l.audience === 'factory' ? /factory/i.test(x.owner) : true));
    const cmp = E.compareDocs(ship.ex || {});
    const headings = E.headingCandidates(prod).filter(h => h.status !== 'ruled-out').map(h => ({ code: h.code, text: h.text })); // 6 digits only for clients
    return {
      broker: (r.st.settings && r.st.settings.brokerName) || 'Your customs broker', brand: E.BRAND, audience: r.l.audience,
      file: { id: ship.id, dest: ship.dest, mode: ship.mode, client: ((r.st.clients || []).find(c => c.id === ship.clientId) || {}).name || '' },
      product: prod ? { name: prod.name } : null,
      questions, docs: ['inv', 'pl', 'bl'].map(k => ({ slot: k, name: { inv: 'Commercial invoice', pl: 'Packing list', bl: 'Bill of lading or air waybill' }[k], file: ship.docs && ship.docs[k] ? ship.docs[k].name : null })),
      certs: reqs.map(x => ({ id: x.id, name: x.name, plain: x.plain, status: x.status, uploaded: !!(r.portal.docs['cert:' + x.id]) })),
      mismatches: cmp.mismatches.map(m => ({ key: m.key, label: m.label, vals: m.vals })), headings,
      contact: (r.st.settings && r.st.settings.contact) || '',
    };
  }
  async function portal(req, res, url) {
    const parts = url.pathname.split('/'); const token = parts[3]; const action = parts[4];
    const r = resolve(token); if (!r) return json(res, 404, { error: 'This link is not valid any more. Ask your broker for a new one.' });
    if (req.method === 'GET' && !action) return json(res, 200, portalView(r));
    const b = (await readJson(req)) || {};
    const by = r.l.audience;
    if (req.method === 'POST' && action === 'answer') {
      const q = E.Q[b.id]; if (!q) return json(res, 400, { error: 'unknown question' });
      if (q.options && !q.options.some(o => o[0] === b.value)) return json(res, 400, { error: 'not an allowed answer' });
      const value = q.text ? String(b.value || '').slice(0, 200) : q.select === 'country' ? String(b.value || '').toUpperCase().slice(0, 2) : b.value;
      r.portal.answers[b.id] = { value, by, at: Date.now() };
    } else if (req.method === 'POST' && action === 'upload') {
      if (!b.file || !b.file.data || !b.slot) return json(res, 400, { error: 'file and slot required' });
      if (Buffer.byteLength(b.file.data, 'base64') > 25 * 1024 * 1024) return json(res, 413, { error: 'Files up to 25 MB.' });
      const dir = path.join(UPLOADS, r.l.ws, r.file.id); fs.mkdirSync(dir, { recursive: true });
      const safe = `${Date.now()}-${String(b.file.name || 'file').replace(/[^\w.-]+/g, '_').slice(-80)}`;
      fs.writeFileSync(path.join(dir, safe), Buffer.from(b.file.data, 'base64'));
      const slot = String(b.slot);
      const out = slot.startsWith('cert:') ? { ex: null, source: 'stored' } : await extractDoc(slot, b.file, r.product, r.file.dest);
      r.portal.docs[slot] = { name: b.file.name, stored: safe, by, at: Date.now(), ex: out.ex, source: out.source, note: out.note || '' };
    } else if (req.method === 'POST' && action === 'resolve') {
      // client answers "which number is right?" for a mismatch
      r.portal.answers['mismatch:' + String(b.key)] = { value: String(b.value || '').slice(0, 60), by, at: Date.now() };
    } else return json(res, 404, { error: 'unknown action' });
    r.ws.updatedAt = Date.now(); writeJsonFile(wsFile(r.ws.id), r.ws);
    json(res, 200, portalView(resolve(token)));
  }
  /* the broker app downloads stored portal files */
  function download(req, res, url) {
    const c = currentUser(req); if (!c) return json(res, 401, { error: 'sign in required' });
    const [, , , fileId, name] = url.pathname.split('/');
    const p = path.normalize(path.join(UPLOADS, c.user.workspaceId, fileId || '', name || ''));
    if (!p.startsWith(path.join(UPLOADS, c.user.workspaceId)) || !fs.existsSync(p)) return json(res, 404, { error: 'not found' });
    res.writeHead(200, { 'content-disposition': `attachment; filename="${path.basename(p).replace(/^\d+-/, '')}"` }); fs.createReadStream(p).pipe(res);
  }

  /* ---------------------------------------------------------------- helpers */
  function toBlock(f) {
    if (!f || !f.data) return null;
    const type = (f.type || '').toLowerCase(), name = (f.name || '').toLowerCase();
    if (type === 'application/pdf' || name.endsWith('.pdf')) return { type: 'pdf', data: f.data, name: f.name };
    if (/^image\/(png|jpeg|jpg|webp|gif)$/.test(type)) return { type: 'image', media_type: type === 'image/jpg' ? 'image/jpeg' : type, data: f.data };
    if (type.startsWith('text/') || /\.(csv|txt|tsv|md|json)$/.test(name)) return { type: 'text', text: Buffer.from(f.data, 'base64').toString('utf8').slice(0, 60000) };
    return null;
  }
  function extractJson(text) { const m = String(text || '').match(/\{[\s\S]*\}/); if (!m) return null; try { return JSON.parse(m[0]); } catch { return null; } }

  /* ---------------------------------------------------------------- router */
  const go = (fn, ...a) => { Promise.resolve(fn(...a)).catch(e => { console.error(e); try { json(res0(a), 500, { error: String(e.message || e) }); } catch {} }); return true; };
  const res0 = a => a[1];
  const route = async function route(req, res, url) {
    const p = url.pathname;
    if (req.method === 'POST' && p === '/api/dissect') return go(dissect, req, res);
    if (req.method === 'POST' && p === '/api/extract') return go(extract, req, res);
    if (req.method === 'POST' && p === '/api/links') return go(createLink, req, res);
    if (p.startsWith('/api/portal/')) return go(portal, req, res, url);
    if (req.method === 'GET' && p.startsWith('/api/files/')) return download(req, res, url), true;
    if (req.method === 'GET' && (p === '/app' || p === '/app/')) return sendFile(res, path.join(PUBLIC, 'app.html')), true;
    if (req.method === 'GET' && /^\/c\/[\w-]+\/?$/.test(p)) return sendFile(res, path.join(PUBLIC, 'portal.html')), true;
    return false;
  };
  route.readCsvDoc = readCsvDoc; route.sanitizeDissect = sanitizeDissect; // exposed for tests
  return route;
  function sendFile(res, f) { fs.readFile(f, (err, buf) => { if (err) return json(res, 404, { error: 'not found' }); res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' }); res.end(buf); }); }
};
