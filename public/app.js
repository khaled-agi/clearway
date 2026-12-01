/* ClearWay v2 broker app. Vanilla JS, hash-routed, no build step.
 * State lives in the broker's workspace on the server (or in this browser in local mode).
 * Clients and factories answer through their own links; what they send arrives in PORTAL and is merged here. */
'use strict';
const CW = window.CW;
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = p => p + '_' + Math.random().toString(36).slice(2, 9);
const now = () => Date.now();
const fmtDate = t => t ? new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '';
const fmtTime = t => t ? new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
const money = (n, cur) => (cur ? cur + ' ' : '') + (Number(n) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const country = c => CW.COUNTRIES[c] || c || '—';
const DOCS = { inv: 'Commercial invoice', pl: 'Packing list', bl: 'Bill of lading or air waybill' };
const DOCS_ZH = { inv: '商业发票', pl: '装箱单', bl: '提单或空运单' };
const FIELD_ZH = { desc: '品名', qty: '数量', cartons: '箱数', weight: '毛重', value: '金额', incoterm: '贸易条款', consignee: '收货人', origin: '原产国', hs: 'HS编码' };
const DEST = { CA: 'Canada', US: 'United States' };

let S = null, USER = null, MODE = 'server', PORTAL = {}, HEALTH = null, UI = { inboxTab: 'all', reqDest: 'CA', reqFilter: '' };

/* ------------------------------------------------------------------ data */
const blank = () => ({ v: 2, settings: { brokerName: '', contact: '', fxUSDCAD: 1.38, mpfMin: '', mpfMax: '' }, clients: [], products: [], files: [], reviews: {}, seq: 1000 });
const getClient = id => S.clients.find(c => c.id === id);
const getProduct = id => S.products.find(p => p.id === id);
const getFile = id => S.files.find(f => f.id === id);
const supplierOf = f => { const p = getProduct(f.productId); return p && (p.suppliers || []).find(s => s.id === f.supplierId) || null; };
const statusOf = f => CW.fileStatus(f, getProduct(f.productId), { supplier: supplierOf(f) });
const who = () => (USER && (USER.name || USER.email)) || 'You';
function log(f, text) { (f.activity = f.activity || []).unshift({ at: now(), text, by: who() }); }
function normalize(st) { const b = blank(); if (!st || st.v !== 2) return b; return Object.assign(b, st, { settings: Object.assign(b.settings, st.settings || {}) }); }

let saveT = null;
function save() {
  clearTimeout(saveT);
  saveT = setTimeout(async () => {
    if (MODE === 'local') { localStorage.setItem('cw2', JSON.stringify(S)); return; }
    const r = await api('/api/state', 'PUT', { state: S }); if (r && r.error) toast('Could not save: ' + r.error);
  }, 300);
}
async function api(url, method, body) {
  try {
    const r = await fetch(url, { method: method || 'GET', headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined, credentials: 'same-origin' });
    return await r.json();
  } catch (e) { return { error: e.message }; }
}
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(t._t); t._t = setTimeout(() => t.classList.remove('show'), 2600); }
async function copy(text, msg) { try { await navigator.clipboard.writeText(text); toast(msg || 'Copied'); } catch { prompt('Copy this:', text); } }
function download(name, text, type) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: type || 'text/plain' })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); }
const readFile = file => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res({ name: file.name, type: file.type || '', data: String(r.result).split(',')[1] }); r.onerror = rej; r.readAsDataURL(file); });

/* what clients and factories sent through their links */
function applyPortal() {
  let changed = false;
  for (const [fileId, p] of Object.entries(PORTAL || {})) {
    const f = getFile(fileId); if (!f) continue;
    const prod = getProduct(f.productId); const sup = supplierOf(f);
    for (const [qid, a] of Object.entries(p.answers || {})) {
      if (qid.startsWith('mismatch:')) { f.resolutions = f.resolutions || {}; if (!f.resolutions[qid] || f.resolutions[qid].at < a.at) { f.resolutions[qid] = a; log(f, `${a.by === 'factory' ? 'Factory' : 'Client'} says the right ${qid.slice(9)} is ${a.value}`); changed = true; } continue; }
      const q = CW.Q[qid]; if (!q) continue;
      const host = q.layer === 'product' ? prod : q.layer === 'supplier' ? sup : f; if (!host) continue;
      host.facts = host.facts || {}; const cur = host.facts[q.sets];
      if (!cur || (cur.at || 0) < a.at) { host.facts[q.sets] = { value: a.value, source: a.by, at: a.at }; log(f, `${a.by === 'factory' ? 'Factory' : 'Client'} answered: ${q.en}`); changed = true; }
    }
    for (const [slot, d] of Object.entries(p.docs || {})) {
      if (slot.startsWith('cert:')) {
        const ruleId = slot.slice(5); prod.certs = prod.certs || [];
        if (!prod.certs.some(c => c.ruleId === ruleId && c.at >= d.at)) { prod.certs = prod.certs.filter(c => c.ruleId !== ruleId); prod.certs.push({ ruleId, name: d.name, by: d.by, at: d.at, stored: d.stored, fileId, verified: false }); log(f, `${d.by === 'factory' ? 'Factory' : 'Client'} uploaded ${d.name}`); changed = true; }
        continue;
      }
      f.docs = f.docs || {}; f.ex = f.ex || {};
      if (!f.docs[slot] || (f.docs[slot].at || 0) < d.at) { f.docs[slot] = { name: d.name, at: d.at, by: d.by, stored: d.stored, source: d.source }; if (d.ex) f.ex[slot] = d.ex; log(f, `${d.by === 'factory' ? 'Factory' : 'Client'} uploaded the ${DOCS[slot] || slot}${d.ex ? '' : ' (not read: ' + (d.note || 'no model') + ')'}`); changed = true; }
    }
  }
  if (changed) save();
  return changed;
}
async function pull() {
  if (MODE !== 'server' || document.querySelector('.modal.open') || (document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName))) return;
  const st = await api('/api/state'); if (!st || st.error) return;
  if (JSON.stringify(st.portal || {}) !== JSON.stringify(PORTAL)) { PORTAL = st.portal || {}; if (applyPortal()) render(); }
}

/* ------------------------------------------------------------------ boot & auth */
async function boot() {
  api('/api/health').then(h => { HEALTH = h; });
  const me = await api('/api/auth/me');
  if (me && me.user) {
    USER = me.user; MODE = 'server';
    const st = await api('/api/state'); S = normalize(st.state); PORTAL = st.portal || {};
    if (!S.settings.brokerName && me.workspace) S.settings.brokerName = me.workspace.name || '';
    applyPortal(); render(); setInterval(pull, 15000);
  } else if (localStorage.getItem('cw2-local') === '1') {
    MODE = 'local'; S = normalize(JSON.parse(localStorage.getItem('cw2') || 'null')); render();
  } else authScreen();
}
function authScreen(mode) {
  mode = mode || 'login';
  $('#root').innerHTML = `<div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px">
  <form class="card pad stack" style="max-width:420px;width:100%;gap:14px" id="authForm">
    <a class="brand" href="/">${logo()}<b>${CW.BRAND}</b></a>
    <h1>${mode === 'login' ? 'Sign in' : 'Create your brokerage workspace'}</h1>
    ${mode === 'signup' ? `<label class="f">Brokerage name<input class="in" name="company" required autocomplete="organization"></label><label class="f">Your name<input class="in" name="name" autocomplete="name"></label>` : ''}
    <label class="f">Email<input class="in" name="email" type="email" required autocomplete="email"></label>
    <label class="f">Password<input class="in" name="password" type="password" required minlength="8" autocomplete="${mode === 'login' ? 'current-password' : 'new-password'}"></label>
    <p class="sm" id="authErr" role="alert" style="color:var(--red-ink)"></p>
    <button class="btn primary" type="submit">${mode === 'login' ? 'Sign in' : 'Create workspace'}</button>
    <p class="sm">${mode === 'login' ? 'New here? <a href="#" data-act="authMode" data-m="signup">Create a workspace</a>' : 'Have an account? <a href="#" data-act="authMode" data-m="login">Sign in</a>'}</p>
    <p class="sm"><a href="#" data-act="tryLocal">Try it with sample data</a> — stays in this browser; client links need an account.</p>
  </form></div>`;
  $('#authForm').onsubmit = async e => {
    e.preventDefault(); const fd = Object.fromEntries(new FormData(e.target));
    const r = await api('/api/auth/' + (mode === 'login' ? 'login' : 'signup'), 'POST', { ...fd, role: 'Broker' });
    if (r.error) { $('#authErr').textContent = r.error; return; }
    location.hash = '#/inbox'; boot();
  };
}

/* ------------------------------------------------------------------ shell */
function logo() { return `<svg class="logo" viewBox="0 0 28 28" aria-hidden="true"><rect width="28" height="28" rx="7" fill="#121A21"/><path d="M8 14.5l4 4 8-9" fill="none" stroke="#7FE0A8" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`; }
function render() {
  const [page, id, tab] = (location.hash || '#/inbox').slice(2).split('/');
  const views = { inbox, file: fileView, products, product: productView, requirements, clients, settings };
  const view = views[page] || inbox;
  const counts = S.files.filter(f => statusOf(f).key === 'ready').length;
  const nav = [['inbox', 'Inbox', S.files.filter(f => !f.exported).length], ['products', 'Products'], ['requirements', 'Requirements'], ['clients', 'Clients'], ['settings', 'Settings']];
  const active = page === 'file' ? 'inbox' : page === 'product' ? 'products' : (views[page] ? page : 'inbox');
  $('#root').innerHTML = `<header class="top"><div class="row"><a class="brand" href="#/inbox">${logo()}<b>${CW.BRAND}</b></a><span class="muted">/</span><span style="font-weight:500;font-size:14px">${esc(S.settings.brokerName || 'Your brokerage')}</span>${MODE === 'local' ? '<span class="pill warn">Local mode</span>' : ''}</div>
    <div class="row sm">${counts ? `<span class="pill ok">${counts} ready to review</span>` : ''}<span>${esc(who())}</span></div></header>
  <div class="shell"><nav class="nav" aria-label="App">${nav.map(([k, l, n]) => `<a href="#/${k}" class="${active === k ? 'on' : ''}">${l}${n ? `<span class="sm">${n}</span>` : ''}</a>`).join('')}</nav>
  <main class="main" id="main">${view(id, tab)}</main></div>`;
  document.title = `${CW.BRAND} — ${{ inbox: 'Inbox', file: id, products: 'Products', product: 'Product', requirements: 'Requirements', clients: 'Clients', settings: 'Settings' }[page] || 'Inbox'}`;
}
window.addEventListener('hashchange', () => { if (S) render(); });

/* ------------------------------------------------------------------ inbox */
function inbox() {
  const rows = S.files.map(f => ({ f, st: statusOf(f) }));
  const by = k => rows.filter(r => r.st.key === k).length;
  const tabs = [['all', 'All', rows.length], ['ready', 'Ready to review', by('ready')], ['fix', 'Needs a fix', by('fix')], ['waiting', 'Waiting on client', by('waiting')], ['exported', 'Exported', by('exported')]];
  const shown = rows.filter(r => UI.inboxTab === 'all' || r.st.key === UI.inboxTab).sort((a, b) => (b.f.updatedAt || 0) - (a.f.updatedAt || 0));
  const pill = k => ({ ready: 'ok', fix: 'bad', waiting: 'warn' }[k] || '');
  return `<div class="page-head"><div class="stack" style="gap:4px"><h1>Inbox</h1><span class="sm">${by('ready')} ready for your review · ${by('fix')} need a fix · ${by('waiting')} waiting on the client</span></div>
    <div class="row">${!S.files.length ? '<button class="btn" data-act="sample">Load sample data</button>' : ''}<button class="btn primary" data-act="newFile">New file</button></div></div>
  <div class="chips" role="tablist">${tabs.map(([k, l, n]) => `<button class="chip ${UI.inboxTab === k ? 'on' : ''}" role="tab" aria-selected="${UI.inboxTab === k}" data-act="inboxTab" data-k="${k}">${l} · ${n}</button>`).join('')}</div>
  ${!S.files.length ? `<div class="card empty"><h2>No files yet</h2><p style="margin-top:6px">Create a file for a client's shipment, send them the link, and ${CW.BRAND} checks what comes back.</p></div>` :
  `<div class="card tablewrap"><table class="t"><thead><tr><th>File</th><th>Client</th><th>Goods</th><th>Route</th><th>Status</th><th>What's next</th><th>Updated</th></tr></thead><tbody>
  ${shown.map(({ f, st }) => { const p = getProduct(f.productId) || {}; const c = getClient(f.clientId) || {}; return `<tr class="click" data-act="go" data-h="#/file/${f.id}"><td><a href="#/file/${f.id}"><b>${esc(f.id)}</b></a></td><td>${esc(c.name)}</td><td class="ink2">${esc(p.name)}</td><td class="ink2">${esc(country(f.origin))} → ${esc(DEST[f.dest] || f.dest)} · ${esc(f.mode)}</td><td><span class="pill ${pill(st.key)}">${st.label}</span></td><td class="ink2">${esc(st.detail || '')}</td><td class="sm">${fmtDate(f.updatedAt)}</td></tr>`; }).join('') || '<tr><td colspan="7" class="empty">Nothing here.</td></tr>'}
  </tbody></table></div>`}`;
}

/* ------------------------------------------------------------------ new file */
function newFileModal() {
  const cl = S.clients.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
  modal(`<h2>New file</h2><p class="sm">One file per shipment. Pick an existing product to reuse its approved record, or add a new one.</p>
  <form id="nf" class="form">
    <label class="f">Client<select class="in" name="clientId"><option value="">New client…</option>${cl}</select></label>
    <label class="f" id="ncWrap">New client name<input class="in" name="clientName" placeholder="e.g. Maple &amp; Co. Home Goods"></label>
    <label class="f wide">Product<select class="in" name="productId" id="nfProduct"><option value="">New product…</option></select></label>
    <label class="f" data-np>Product name<input class="in" name="productName" placeholder="e.g. Bluetooth kitchen scale"></label>
    <label class="f wide" data-np>What it is, in the client's words<textarea class="in" name="desc" placeholder="Smart kitchen scale with LED display, Bluetooth to a phone app, runs on 2 AAA batteries"></textarea></label>
    <label class="f" data-np>Factory<input class="in" name="supplier" placeholder="e.g. Shenzhen Luxin Electronics"></label>
    <label class="f">Made in<select class="in" name="origin">${Object.entries(CW.COUNTRIES).map(([k, v]) => `<option value="${k}" ${k === 'CN' ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
    <label class="f">Going to<select class="in" name="dest"><option value="CA">Canada</option><option value="US">United States</option></select></label>
    <label class="f">Mode<select class="in" name="mode"><option>Ocean</option><option>Air</option><option>Truck</option><option>Courier</option></select></label>
    <label class="f">Port of loading<input class="in" name="pol" placeholder="Yantian"></label>
    <label class="f">Port of arrival<input class="in" name="pod" placeholder="Vancouver"></label>
    <label class="f">Units<input class="in" name="units" type="number" min="0" placeholder="1200"></label>
    <label class="f">Invoice value<input class="in" name="value" type="number" min="0" step="0.01" placeholder="11400"></label>
    <label class="f">Currency<select class="in" name="currency"><option>USD</option><option>CAD</option><option>EUR</option><option>CNY</option></select></label>
    <label class="f">Terms of sale<input class="in" name="incoterm" placeholder="FOB Shenzhen"></label>
    <div class="wide row" style="justify-content:flex-end"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" type="submit">Create file</button></div>
  </form>`);
  const form = $('#nf');
  const sync = () => {
    const cid = form.clientId.value; $('#ncWrap').style.display = cid ? 'none' : '';
    const prods = S.products.filter(p => p.clientId === cid);
    form.productId.innerHTML = '<option value="">New product…</option>' + prods.map(p => `<option value="${p.id}">${esc(p.name)}${p.approved && Object.keys(p.approved).length ? ' · approved' : ''}</option>`).join('');
    syncP();
  };
  const syncP = () => { const pid = form.productId.value; form.querySelectorAll('[data-np]').forEach(el => el.style.display = pid ? 'none' : ''); if (pid) { const p = getProduct(pid); const s = (p.suppliers || [])[0]; if (s && s.facts && s.facts.origin) form.origin.value = s.facts.origin.value; } };
  form.clientId.onchange = sync; form.productId.onchange = syncP; sync();
  form.onsubmit = e => { e.preventDefault(); createFile(Object.fromEntries(new FormData(form))); };
}
function createFile(d) {
  let client = getClient(d.clientId);
  if (!client) { if (!d.clientName) return toast('Name the client'); client = { id: uid('c'), name: d.clientName, country: d.dest, createdAt: now() }; S.clients.push(client); }
  let product = getProduct(d.productId), supplier;
  if (!product) {
    if (!d.productName) return toast('Name the product');
    supplier = { id: uid('s'), name: d.supplier || 'Factory', facts: { origin: { value: d.origin, source: 'broker', at: now() } } };
    product = { id: uid('p'), clientId: client.id, name: d.productName, desc: d.desc || d.productName, facts: {}, suppliers: [supplier], certs: [], approved: {}, createdAt: now() };
    const kw = CW.factsFromDescription(product.desc); Object.assign(product.facts, kw);
    S.products.push(product);
  } else {
    supplier = (product.suppliers || []).find(s => s.facts && s.facts.origin && s.facts.origin.value === d.origin);
    if (!supplier) { supplier = { id: uid('s'), name: d.supplier || 'New factory', facts: { origin: { value: d.origin, source: 'broker', at: now() } } }; (product.suppliers = product.suppliers || []).push(supplier); }
  }
  S.seq = (S.seq || 1000) + 1;
  const f = { id: 'SH-' + S.seq, clientId: client.id, productId: product.id, supplierId: supplier.id, origin: d.origin, dest: d.dest, mode: d.mode, pol: d.pol, pod: d.pod, units: Number(d.units) || 0, value: Number(d.value) || 0, currency: d.currency, incoterm: d.incoterm, docs: {}, ex: {}, facts: {}, cost: {}, createdAt: now(), updatedAt: now(), activity: [] };
  log(f, `File created${product.approved && product.approved[f.dest] ? ' for an approved product' : ''}`);
  S.files.push(f); save(); closeModal(); location.hash = `#/file/${f.id}`;
  if (!d.productId) aiRead(product, f.dest, null, true);
}

/* ------------------------------------------------------------------ file */
function fileView(id, tab) {
  const f = getFile(id); if (!f) return `<div class="card empty">File not found. <a href="#/inbox">Back to inbox</a></div>`;
  tab = tab || 'checks';
  const p = getProduct(f.productId) || { facts: {}, name: '' }; const c = getClient(f.clientId) || {}; const sup = supplierOf(f);
  const st = statusOf(f); const approved = p.approved && p.approved[f.dest];
  const canExport = st.key === 'ready' && approved;
  const tabs = [['checks', 'Checks'], ['documents', 'Documents'], ['interview', 'Product interview'], ['cost', 'Route and cost'], ['activity', 'Activity']];
  const body = { checks: fileChecks, documents: fileDocs, interview: fileInterview, cost: fileCost, activity: fileActivity }[tab] || fileChecks;
  return `<a href="#/inbox" class="sm" style="text-decoration:none">← Inbox</a>
  <div class="page-head"><div class="stack" style="gap:6px"><div class="row"><h1>${esc(f.id)} · ${esc(p.name)}</h1><span class="pill ${({ ready: 'ok', fix: 'bad', waiting: 'warn' })[st.key] || ''}">${st.label}</span></div>
    <span class="sm ink2">${esc(c.name)} · Factory: ${esc(sup ? sup.name : '—')} · ${esc(country(f.origin))} → ${esc(DEST[f.dest])} · ${esc(f.mode)}${f.units ? ' · ' + f.units.toLocaleString() + ' units' : ''}${f.value ? ' · ' + esc(f.currency) + ' ' + Number(f.value).toLocaleString() : ''}${f.incoterm ? ' · ' + esc(f.incoterm) : ''}</span></div>
    <div class="row"><button class="btn" data-act="link" data-a="client" data-f="${f.id}">Copy client link</button><button class="btn" data-act="link" data-a="factory" data-f="${f.id}">Copy factory link</button>
    <button class="btn primary" data-act="export" data-f="${f.id}" ${canExport && !f.exported ? '' : 'disabled'} title="${f.exported ? 'Already exported' : canExport ? '' : 'Resolve the checks and approve the classification first'}">${f.exported ? 'Exported' : 'Approve &amp; export'}</button></div></div>
  <nav class="tabs" aria-label="File sections">${tabs.map(([k, l]) => `<a href="#/file/${f.id}/${k}" class="${tab === k ? 'on' : ''}">${l}</a>`).join('')}</nav>
  ${body(f, p, c, sup)}`;
}
function toFix(f, p, sup) {
  const items = [];
  const cmp = CW.compareDocs(f.ex || {});
  cmp.mismatches.forEach(m => { const res = f.resolutions && f.resolutions['mismatch:' + m.key]; const vals = Object.entries(m.vals).filter(([, v]) => v).map(([d, v]) => `${DOCS[d].split(' ')[0].toLowerCase()} says ${v}`).join(', ');
    items.push({ id: 'mm:' + m.key, title: `${m.label} doesn't match`, detail: vals + (res ? ` · client says ${res.value}` : ''), who: 'factory', en: `Confirm the ${m.label.toLowerCase()}: ${vals}. Reissue the document that is wrong.`, zh: `请确认${FIELD_ZH[m.key] || m.label}：${Object.entries(m.vals).filter(([, v]) => v).map(([d, v]) => `${DOCS_ZH[d]}为 ${v}`).join('，')}。请重新出具有误的单据。` }); });
  ['inv', 'pl', 'bl'].filter(k => !(f.docs || {})[k]).forEach(k => items.push({ id: 'doc:' + k, title: `${DOCS[k]} not received`, detail: 'Upload it or ask the client', who: 'client', en: `Upload the ${DOCS[k].toLowerCase()}.`, zh: `请上传${DOCS_ZH[k]}。` }));
  CW.requirements(p, { dest: f.dest, mode: f.mode, shipment: f, supplier: sup }).filter(r => r.status === 'missing' || r.status === 'expired').forEach(r => items.push({ id: 'cert:' + r.id, title: `${r.name}`, detail: `${r.status === 'expired' ? 'Expired' : 'Missing'} · from ${r.owner}`, who: /factory/i.test(r.owner) ? 'factory' : 'client', en: `Send the ${r.name}.`, zh: `请提供：${r.name}。` }));
  const iv = CW.interview(p, { dest: f.dest, shipment: f, supplier: sup });
  const approved = p.approved && p.approved[f.dest];
  iv.open.filter(q => approved ? q.layer === 'shipment' : true).forEach(q => items.push({ id: 'q:' + q.id, title: q.en, detail: `${q.layer === 'product' ? 'Product question' : q.layer === 'supplier' ? 'Factory question' : 'Shipment question'}${q.decides.why[0] ? ' · ' + q.decides.why[0] : ''}`, who: q.audience, en: q.en, zh: q.zh }));
  return items;
}
function fileChecks(f, p, c, sup) {
  const approved = p.approved && p.approved[f.dest];
  const iv = CW.interview(p, { dest: f.dest, shipment: f, supplier: sup });
  const cmp = CW.compareDocs(f.ex || {});
  const reqs = CW.requirements(p, { dest: f.dest, mode: f.mode, shipment: f, supplier: sup });
  const lane = CW.laneChecks(p, { dest: f.dest, mode: f.mode, origin: f.origin, shipment: f, supplier: sup });
  const fixes = toFix(f, p, sup);
  const heads = CW.headingCandidates(p);
  const acct = f.dest === 'CA' ? (c.carmSecurity ? null : 'The importer has no CARM financial security on file. Without it, goods can\'t be released before duties are paid.') : (c.usBond ? null : 'The importer has no US customs bond on file. Formal entries need one.');
  const pillFor = s => ({ 'on-file': 'ok', 'expires-soon': 'warn', missing: 'bad', expired: 'bad', 'to-confirm': '' })[s] || '';
  const labelFor = s => ({ 'on-file': 'On file', 'expires-soon': 'Expires soon', missing: 'Missing', expired: 'Expired', 'to-confirm': 'To confirm' })[s] || s;
  const lanePill = s => ({ ok: 'ok', no: '', warn: 'warn', check: 'warn', info: '', open: 'bad' })[s] || '';
  return `${acct ? `<div class="notice"><b>Importer account:</b> ${esc(acct)} <a href="#/clients">Update the client</a></div>` : ''}
  <section class="card strip">
    <div><span class="k">From the product record</span><span style="font-weight:600">${approved ? `Approved ${esc(approved.code)} for ${DEST[f.dest]} · ${esc(approved.by)} · ${fmtDate(approved.at)}` : 'New product: needs the interview and your approval'}</span>
      <span class="sm ink2">Interview ${iv.progress.answered} of ${iv.progress.total}${iv.confirm.length ? ` · ${iv.confirm.length} to confirm` : ''} · <a href="#/file/${f.id}/interview">Open interview</a></span></div>
    <div><span class="k">Checked for this shipment</span><span style="font-weight:600">${cmp.docs.length ? (cmp.mismatches.length ? `${cmp.mismatches.length} field${cmp.mismatches.length > 1 ? 's' : ''} disagree across documents` : 'Documents agree') : 'No documents yet'}</span>
      <span class="sm ink2">${['inv', 'pl', 'bl'].map(k => `${DOCS[k].split(' ')[0]} ${(f.docs || {})[k] ? '✓' : '—'}`).join(' · ')}</span></div>
  </section>
  <div class="grid2"><div class="main" style="padding:0;gap:20px">
    <section class="card"><div class="between" style="padding:16px 20px"><h2>Documents compared</h2><a class="sm" href="#/file/${f.id}/documents">Upload or view documents</a></div>
    ${cmp.docs.length ? `<div class="tablewrap"><table class="t"><thead><tr><th>Field</th>${cmp.docs.map(d => `<th>${DOCS[d]}</th>`).join('')}<th>Result</th></tr></thead><tbody>
      ${cmp.rows.filter(r => !r.missing).map(r => `<tr><td><b>${esc(r.label)}</b></td>${cmp.docs.map(d => `<td class="${r.mismatch ? 'bad' : ''}">${esc(r.vals[d] || '—')}</td>`).join('')}<td>${r.mismatch ? '<span class="pill bad">Mismatch</span>' : '<span class="pill ok">Agrees</span>'}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">Waiting for the invoice, packing list and bill of lading.</p>'}</section>
    <section class="card pad"><div class="between"><h2>Required for ${DEST[f.dest]}</h2><span class="sm">From the product facts · <a href="#/requirements">rules</a></span></div>
      <div class="list">${reqs.map(r => `<div class="li"><div><div class="t1">${esc(r.name)}</div><div class="t2">${esc(r.because.join(', '))} · ${esc(r.agency)} · from ${esc(r.owner)}${r.cert && !r.cert.verified ? ' · received, not yet checked' : ''}</div></div><div class="row">${r.status !== 'on-file' || (r.cert && !r.cert.verified) ? `<button class="link" data-act="certModal" data-p="${p.id}" data-r="${r.id}">${r.cert ? 'Check it' : r.status === 'to-confirm' ? 'Confirm' : 'Mark on file'}</button>` : ''}<span class="pill ${pillFor(r.status)}">${labelFor(r.status)}</span></div></div>`).join('') || '<p class="sm">No requirements matched yet. Answer the product interview.</p>'}</div></section>
    <section class="card pad"><h2>Origin, route and destination</h2><div class="list">${lane.map(x => `<div class="li"><div><div class="t1">${esc(x.title)}</div><div class="t2">${esc(x.detail)}</div></div><span class="pill ${lanePill(x.status)}">${esc(x.basis)}</span></div>`).join('')}</div></section>
  </div><div class="side">
    <section class="card pad"><div class="between"><h2>To fix · ${fixes.length}</h2></div>
      <div class="list">${fixes.map(x => `<div class="li"><div><div class="t1">${esc(x.title)}</div><div class="t2">${esc(x.detail)}</div></div><span class="tag ${x.who === 'factory' ? 'supplier' : 'shipment'}">${x.who}</span></div>`).join('') || '<p class="sm">Nothing to fix.</p>'}</div>
      ${fixes.length ? `<div class="row" style="margin-top:12px"><button class="btn small" data-act="fixReq" data-f="${f.id}" data-w="factory">Copy request to factory</button><button class="btn small" data-act="fixReq" data-f="${f.id}" data-w="client">Copy request to client</button></div>` : ''}</section>
    <section class="card pad stack"><h2>Classification</h2>
      <div class="list">${heads.map(h => `<div class="li"><div><div class="t1"><span class="mono">${esc(h.code)}</span> ${esc(h.text)}</div><div class="t2">${esc(h.why || '')}${h.source === 'ai' ? ' · suggested by AI' : ''}</div></div><span class="pill ${h.status === 'likely' ? 'ok' : h.status === 'ruled-out' ? '' : 'warn'}">${{ likely: 'Likely', open: 'Open', 'ruled-out': 'Ruled out', suggested: 'Suggested' }[h.status] || h.status}</span></div>`).join('') || '<p class="sm">No heading suggestion yet. Run "Read with AI" in the interview, or classify it yourself.</p>'}</div>
      ${approvalForm(p, f.dest, f.id)}</section>
  </div></div>`;
}
function approvalForm(p, dest, fileId) {
  const a = p.approved && p.approved[dest];
  if (a) return `<div class="notice info"><b>Approved:</b> <span class="mono">${esc(a.code)}</span>${a.rate !== '' && a.rate != null ? ` · duty ${esc(a.rate)}%` : ''} · ${esc(a.by)} · ${fmtTime(a.at)} <button class="link" data-act="unapprove" data-p="${p.id}" data-d="${dest}">Change</button></div>`;
  return `<form class="stack" data-form="approve" data-p="${p.id}" data-d="${dest}" data-f="${fileId || ''}" style="gap:10px">
    <label class="f">Full tariff code for ${DEST[dest]}<input class="in mono" name="code" required placeholder="${dest === 'CA' ? '8423.10.00.00' : '8423.10.0000'}" data-act-input="rateHint"></label>
    <label class="f">Duty rate % <span class="sm" style="font-weight:400">(from the tariff schedule)</span><input class="in" name="rate" type="number" step="0.01" min="0" placeholder="e.g. 6.5"></label>
    <button class="btn">Approve code</button><span class="sm">Only licensed staff should approve. Your name and the time are logged and used on every repeat shipment.</span></form>`;
}

function fileDocs(f, p, c, sup) {
  const slots = ['inv', 'pl', 'bl'];
  const approved = p.approved && p.approved[f.dest];
  const reqs = CW.requirements(p, { dest: f.dest, mode: f.mode, shipment: f, supplier: sup }).filter(r => r.kind === 'cert');
  return `<div class="grid2"><div class="main" style="padding:0">
    ${slots.map(k => { const d = (f.docs || {})[k]; const ex = (f.ex || {})[k];
      return `<section class="card pad stack" style="gap:10px"><div class="between"><h2>${DOCS[k]}</h2>${d ? `<span class="pill ok">Received</span>` : '<span class="pill warn">Not received</span>'}</div>
      ${d ? `<span class="sm">${esc(d.name)} · from ${esc(d.by || 'broker')} · ${fmtTime(d.at)}${d.stored ? ` · <a href="/api/files/${f.id}/${encodeURIComponent(d.stored)}">download</a>` : ''}${d.source === 'csv' ? ' · read exactly from CSV' : d.source === 'ai' ? ' · read by AI, check the values' : ''}</span>` : ''}
      ${ex ? `<div class="tablewrap"><table class="t">${CW.compareDocs({ [k]: ex }).rows.filter(r => !r.missing).map(r => `<tr><td class="sm" style="width:160px">${esc(r.label)}</td><td>${esc(r.vals[k])}</td></tr>`).join('')}</table></div>` : d ? '<p class="sm">Not read yet. Upload a CSV, or configure an AI model to read PDFs and photos.</p>' : ''}
      <label class="btn small" style="align-self:flex-start">${d ? 'Replace' : 'Upload'}<input type="file" hidden accept=".pdf,.csv,.txt,.png,.jpg,.jpeg,.webp" data-change="upload" data-f="${f.id}" data-slot="${k}"></label></section>`; }).join('')}
  </div><div class="side">
    <section class="card pad"><h2>Certificates</h2><div class="list">${reqs.map(r => `<div class="li"><div><div class="t1">${esc(r.name)}</div><div class="t2">${r.cert ? `${esc(r.cert.name || 'On file')}${r.cert.expires ? ' · expires ' + esc(r.cert.expires) : ''}${r.cert.stored ? ` · <a href="/api/files/${esc(r.cert.fileId || f.id)}/${encodeURIComponent(r.cert.stored)}">download</a>` : ''}` : 'From ' + esc(r.owner)}</div></div><button class="link" data-act="certModal" data-p="${p.id}" data-r="${r.id}">${r.cert ? 'Edit' : 'Add'}</button></div>`).join('') || '<p class="sm">No certificates required by the current facts.</p>'}</div></section>
    <section class="card pad stack"><h2>Document pack</h2><p class="sm">Prepared from the file, the product record and the client account. Missing fields are highlighted.</p>
      <div class="row"><button class="btn small" data-act="pack" data-f="${f.id}">Preview ${f.dest === 'CA' ? 'Canada Customs Invoice' : 'entry data'}</button><button class="btn small" data-act="exportCsv" data-f="${f.id}" ${approved ? '' : 'disabled title="Approve the classification first"'}>Export entry data (CSV)</button></div></section>
  </div></div>`;
}

/* ------------------------------------------------------------------ interview (shared by file and product pages) */
function interviewBlock(p, dest, f) {
  const sup = f ? supplierOf(f) : (p.suppliers || [])[0];
  const iv = CW.interview(p, { dest, shipment: f, supplier: sup });
  const heads = iv.headings;
  const layers = [['product', 'Product · asked once'], ['supplier', 'Factory · asked once per supplier'], ['shipment', 'This shipment · asked every time']];
  const nextId = iv.next && iv.next.id;
  const ai = HEALTH && HEALTH.provider && HEALTH.provider !== 'none';
  const card = q => {
    const v = q.fact ? q.fact.value : undefined;
    const src = q.fact ? q.fact.source : '';
    const shown = q.options ? (q.options.find(o => o[0] === v) || [])[1] : q.select === 'country' ? country(v) : v;
    const opts = q.options ? q.options.map(o => `<button class="opt ${v === o[0] ? 'on' : ''}" data-act="answer" data-q="${q.id}" data-v='${esc(JSON.stringify(o[0]))}' data-p="${p.id}" data-f="${f ? f.id : ''}" data-s="${sup ? sup.id : ''}">${esc(o[1])}</button>`).join('')
      : q.select === 'country' ? `<select class="in" style="max-width:260px" data-change="answerSel" data-q="${q.id}" data-p="${p.id}" data-f="${f ? f.id : ''}" data-s="${sup ? sup.id : ''}"><option value="">Choose…</option>${Object.entries(CW.COUNTRIES).map(([k, n]) => `<option value="${k}" ${v === k ? 'selected' : ''}>${n}</option>`).join('')}</select>`
      : `<input class="in" style="max-width:360px" value="${esc(v || '')}" placeholder="Type the answer" data-change="answerSel" data-q="${q.id}" data-p="${p.id}" data-f="${f ? f.id : ''}" data-s="${sup ? sup.id : ''}">`;
    const why = [...q.decides.why, ...q.decides.rules.slice(0, 3)];
    return `<div class="q ${q.id === nextId ? 'next' : ''}" id="q-${q.id}">
      <div class="between"><span style="font-weight:600">${esc(q.en)}</span>${q.answered ? `<span class="answer ${src === 'ai' || src === 'keywords' ? 'ai' : ''}">${esc(shown === undefined ? String(v) : shown)}</span>` : ''}</div>
      <div class="row sm"><span class="tag ${q.layer}">${q.layer}</span><span>Best answered by the ${q.audience}</span>${q.fact ? `<span>· ${src === 'ai' ? 'AI read it' : src === 'keywords' ? 'From description keywords' : 'Answered by the ' + esc(src)}${q.fact.evidence ? ': “' + esc(q.fact.evidence) + '”' : ''}</span>` : ''}${q.needsConfirm ? `<button class="link" data-act="confirmFact" data-q="${q.id}" data-p="${p.id}" data-f="${f ? f.id : ''}" data-s="${sup ? sup.id : ''}">Confirm</button>` : ''}</div>
      <div class="opts">${opts}</div>
      ${why.length ? `<p class="why"><b>Why we ask:</b> decides ${esc(why.map(w => /^[A-Z][a-z]/.test(w) ? w.charAt(0).toLowerCase() + w.slice(1) : w).join('; '))}.</p>` : ''}
    </div>`;
  };
  return `<div class="grid2"><div class="main" style="padding:0;gap:14px">
    <div class="between"><span class="sm">${iv.progress.answered} of ${iv.progress.total} answered${iv.confirm.length ? ` · ${iv.confirm.length} to confirm` : ''}. Questions appear when an earlier answer makes them matter.</span>
      <div class="row"><label class="btn small">Add spec sheet or photo<input type="file" hidden accept=".pdf,.png,.jpg,.jpeg,.webp,.csv,.txt" data-change="aiFile" data-p="${p.id}" data-d="${dest}"></label><button class="btn small primary" data-act="aiRead" data-p="${p.id}" data-d="${dest}">${ai ? 'Read with AI' : 'Read description'}</button></div></div>
    ${(p.unclear || []).length ? `<div class="notice info"><b>AI says still unclear:</b> ${esc(p.unclear.join('; '))}</div>` : ''}
    ${layers.map(([layer, label]) => { const qs = iv.items.filter(q => q.layer === layer && (layer !== 'shipment' || f)); if (!qs.length) return ''; return `<h3 style="margin-top:6px">${label}</h3>${qs.sort((a, b) => (a.answered - b.answered) || (b.weight - a.weight)).map(card).join('')}`; }).join('')}
  </div><div class="side">
    <section class="card pad"><h2>What the answers decide</h2><p class="sm">Updates with every answer. Your team confirms the result.</p>
      <h3 class="k" style="margin-top:12px">Heading</h3><div class="list">${heads.map(h => `<div class="li"><div><div class="t1"><span class="mono">${esc(h.code)}</span> ${esc(h.text)}</div><div class="t2">${esc(h.why || '')}</div></div><span class="pill ${h.status === 'likely' ? 'ok' : h.status === 'ruled-out' ? '' : 'warn'}">${{ likely: 'Likely', open: 'Open', 'ruled-out': 'Ruled out', suggested: 'AI suggests' }[h.status]}</span></div>`).join('') || '<p class="sm">No heading yet.</p>'}</div>
      <h3 class="k" style="margin-top:12px">Requirements for ${DEST[dest]}</h3><div class="list">${CW.requirements(p, { dest, shipment: f, supplier: sup }).map(r => `<div class="li"><span>${esc(r.name)}</span><span class="pill ${r.status === 'on-file' ? 'ok' : r.status === 'missing' || r.status === 'expired' ? 'bad' : ''}">${r.status === 'on-file' ? 'On file' : r.status === 'missing' ? 'Missing' : r.status === 'expired' ? 'Expired' : 'Confirm'}</span></div>`).join('') || '<p class="sm">None yet.</p>'}</div>
      ${f ? `<h3 class="k" style="margin-top:12px">Exceptions and relief checked</h3><div class="list">${CW.laneChecks(p, { dest, origin: f.origin, shipment: f, supplier: sup }).filter(x => ['fta', 'ca-china-surtax', 'us-301', 'us-232', 'relief', 'transship'].includes(x.id)).map(x => `<div class="li"><div><div class="t1">${esc(x.title)}</div><div class="t2">${esc(x.detail)}</div></div></div>`).join('')}</div>` : ''}
    </section></div></div>`;
}
function fileInterview(f, p) { return interviewBlock(p, f.dest, f); }

/* ------------------------------------------------------------------ route and cost */
function fileCost(f, p, c, sup) {
  const a = p.approved && p.approved[f.dest];
  const k = f.cost || {};
  const fx = k.fx !== undefined ? k.fx : f.currency === (f.dest === 'CA' ? 'CAD' : 'USD') ? 1 : f.currency === 'USD' && f.dest === 'CA' ? S.settings.fxUSDCAD : '';
  const rate = k.dutyRate !== undefined && k.dutyRate !== '' ? k.dutyRate : a && a.rate !== '' && a.rate != null ? a.rate : (a && CW.KNOWN_RATES[f.dest] && CW.KNOWN_RATES[f.dest][a.code]) != null ? CW.KNOWN_RATES[f.dest][a.code] : '';
  const input = { dest: f.dest, value: f.value, fx, incoterm: f.incoterm, freightIntl: k.freightIntl, freightInland: k.freightInland, insurance: k.insurance, brokerFee: k.brokerFee, dutyRate: rate, extraDutyRate: k.extraDutyRate, surtaxRate: k.surtaxRate, mode: f.mode, units: f.units, settings: S.settings };
  const r = CW.landedCost(input);
  const lane = CW.laneChecks(p, { dest: f.dest, origin: f.origin, shipment: f, supplier: sup });
  const cur = f.dest === 'CA' ? 'CAD' : 'USD';
  const fld = (key, label, val, hint) => `<label class="f">${label}${hint ? ` <span class="sm" style="font-weight:400">${hint}</span>` : ''}<input class="in" type="number" step="0.01" min="0" value="${esc(val === undefined ? '' : val)}" data-change="cost" data-f="${f.id}" data-k="${key}"></label>`;
  return `<div class="grid2"><div class="main" style="padding:0">
    <section class="card pad stack"><h2>Inputs</h2><div class="form">
      ${fld('fx', `Exchange rate ${esc(f.currency)} → ${cur}`, fx, f.dest === 'CA' ? '(Bank of Canada, date of direct shipment)' : '')}
      ${fld('dutyRate', 'Duty rate %', rate, a ? `for ${esc(a.code)}` : '(approve a code first)')}
      ${fld('extraDutyRate', 'Additional duties %', k.extraDutyRate, f.dest === 'US' ? '(Section 301 / 232 if any)' : '')}
      ${f.dest === 'CA' ? fld('surtaxRate', 'Surtax %', k.surtaxRate, '(if a surtax order applies)') : ''}
      ${fld('freightIntl', `International freight (${esc(f.currency)})`, k.freightIntl)}${fld('insurance', `Insurance (${esc(f.currency)})`, k.insurance)}
      ${fld('freightInland', `Inland freight (${cur})`, k.freightInland)}${fld('brokerFee', `Brokerage fee (${cur})`, k.brokerFee)}
    </div></section>
    <section class="card pad"><h2>What applies on this lane, and why</h2><div class="list">${lane.map(x => `<div class="li"><div><div class="t1">${esc(x.title)}</div><div class="t2">${esc(x.detail)}</div></div><span class="pill">${esc(x.basis)}</span></div>`).join('')}</div></section>
  </div><div class="side">
    <section class="card pad"><h2>Landed cost estimate (${cur})</h2>
      <div class="list">${r.lines.map(l => `<div class="li"><div><div>${esc(l.label)}</div>${l.note ? `<div class="t2">${esc(l.note)}</div>` : ''}</div><span class="mono">${money(l.amount)}</span></div>`).join('')}
      <div class="li" style="border-top:2px solid var(--ink)"><b>Total landed</b><b class="mono">${money(r.total)}</b></div>
      ${f.units ? `<div class="li"><b>Per unit (${f.units.toLocaleString()})</b><b class="mono">${money(r.perUnit)}</b></div>${r.recoverableTax ? `<div class="li"><span>Per unit if GST is recovered</span><span class="mono">${money(r.perUnitExTax)}</span></div>` : ''}` : ''}</div>
      <p class="sm" style="margin-top:10px">${!fx ? 'Set the exchange rate. ' : ''}${!r.rateKnown ? 'Set the duty rate for the approved code. ' : ''}An estimate for planning; duties are final when the entry is filed.</p>
      <button class="btn small" style="margin-top:10px" data-act="shareCost" data-f="${f.id}">Copy estimate for the client</button></section>
  </div></div>`;
}
function fileActivity(f) { return `<section class="card pad"><h2>Activity</h2><div class="list">${(f.activity || []).map(a => `<div class="li"><span>${esc(a.text)}</span><span class="sm">${esc(a.by || '')} · ${fmtTime(a.at)}</span></div>`).join('') || '<p class="sm">Nothing yet.</p>'}</div></section>`; }

/* ------------------------------------------------------------------ products */
function products() {
  return `<div class="page-head"><div class="stack" style="gap:4px"><h1>Products</h1><span class="sm">One record per product. Approve it once; every repeat shipment reuses the answers, code and certificates.</span></div></div>
  <div class="card tablewrap"><table class="t"><thead><tr><th>Product</th><th>Client</th><th>Heading</th><th>Approved</th><th>Interview</th><th>Certificates</th></tr></thead><tbody>
  ${S.products.map(p => { const iv = CW.interview(p, { dest: 'CA', supplier: (p.suppliers || [])[0] }); const dests = Object.keys(p.approved || {}); const best = CW.headingCandidates(p).find(h => h.status === 'likely' || h.status === 'suggested');
    const reqs = dests.length ? CW.requirements(p, { dest: dests[0], supplier: (p.suppliers || [])[0] }).filter(r => r.kind === 'cert') : []; const miss = reqs.filter(r => r.status === 'missing' || r.status === 'expired').length;
    return `<tr class="click" data-act="go" data-h="#/product/${p.id}"><td><a href="#/product/${p.id}"><b>${esc(p.name)}</b></a></td><td>${esc((getClient(p.clientId) || {}).name)}</td><td class="mono">${esc(best ? best.code : '—')}</td><td>${dests.map(d => `<span class="pill ok">${d} ${esc(p.approved[d].code)}</span>`).join(' ') || '<span class="pill warn">Not approved</span>'}</td><td class="sm">${iv.progress.answered}/${iv.progress.total}</td><td>${dests.length ? (miss ? `<span class="pill bad">${miss} missing</span>` : '<span class="pill ok">All on file</span>') : '<span class="pill">—</span>'}</td></tr>`; }).join('') || '<tr><td colspan="6" class="empty">Products appear when you create a file.</td></tr>'}
  </tbody></table></div>`;
}
function productView(id) {
  const p = getProduct(id); if (!p) return `<div class="card empty">Product not found.</div>`;
  const files = S.files.filter(f => f.productId === p.id);
  const dest = (files[0] && files[0].dest) || Object.keys(p.approved || {})[0] || 'CA';
  return `<a href="#/products" class="sm" style="text-decoration:none">← Products</a>
  <div class="page-head"><div class="stack" style="gap:6px"><h1>${esc(p.name)}</h1><span class="sm ink2">${esc((getClient(p.clientId) || {}).name)} · ${esc(p.desc)}</span></div></div>
  <div class="grid2"><div class="main" style="padding:0">
    <section class="card pad stack"><h2>Approved codes</h2>${['CA', 'US'].map(d => `<div><h3 class="k">${DEST[d]}</h3>${approvalForm(p, d, '')}</div>`).join('')}</section>
  </div><div class="side">
    <section class="card pad"><h2>Factories</h2><div class="list">${(p.suppliers || []).map(s => `<div class="li"><div><div class="t1">${esc(s.name)}</div><div class="t2">Made in ${esc(country(s.facts && s.facts.origin && s.facts.origin.value))}</div></div></div>`).join('')}</div></section>
    <section class="card pad"><h2>Shipments</h2><div class="list">${files.map(f => `<div class="li"><a href="#/file/${f.id}">${esc(f.id)}</a><span class="pill ${statusOf(f).key === 'ready' ? 'ok' : ''}">${statusOf(f).label}</span></div>`).join('') || '<p class="sm">None yet.</p>'}</div></section>
  </div></div>
  <h2 style="margin-top:8px">Product interview</h2>${interviewBlock(p, dest, null)}`;
}

/* ------------------------------------------------------------------ requirements library */
const CHANGES = [
  { m: 'US', when: 'Proposed · comments closed Dec 7, 2026', title: 'CBP proposes new rules for low-value shipments', text: 'Electronic filing and bonds for informal entries.', url: 'https://www.ghy.com/trade-compliance/cbp-proposes-new-low-value-shipment-rules/' },
  { m: 'US', when: 'In effect since Jun 24, 2026', title: 'De minimis exemption suspended indefinitely', text: 'Shipments of $800 or less need an informal or formal entry.', url: 'https://www.bdo.com/insights/tax/cbp-suspends-de-minimis-exemption-and-introduces-new-postal-entry-requirements' },
  { m: 'US', when: 'In effect since Jul 8, 2026', title: 'CPSC certificate data filed with every entry', text: 'Certificate data goes with the entry, or by reference to the CPSC product registry.', url: 'https://www.cpsc.gov/Business--Manufacturing/Business-Education/Business-Guidance/Certificates' },
  { m: 'US', when: 'Court ruling · Feb 20, 2026', title: 'Supreme Court strikes down IEEPA tariffs', text: 'Importers who paid these duties may be owed refunds.', url: 'https://www.steptoe.com/en/news-publications/global-trade-and-investment-law-blog/us-supreme-court-strikes-down-ieepa-tariffs.html' },
  { m: 'CA', when: 'In effect since Mar 1, 2026', title: 'China surtax on electric vehicles repealed', text: 'The 25% surtax on listed steel and aluminum goods continues.', url: 'https://www.ghy.com/trade-compliance/canada-repeals-china-ev-surtax/' },
  { m: 'ALL', when: 'Takes effect Jan 1, 2028', title: 'HS 2028 edition', text: '299 sets of changes. Every approved product code needs a review.', url: 'https://www.wcoomd.org/en/topics/nomenclature/instrument-and-tools/hs-nomenclature-2028-edition/amendments-effective-from-1-january-2028.aspx' },
];
function requirements() {
  const d = UI.reqDest;
  const label = a => (CW_ATTR[a] || a);
  const list = window.CATALOG.filter(r => r.m.includes(d)).filter(r => UI.reqFilter !== 'review' || !S.reviews[r.id]);
  return `<div class="page-head"><div class="stack" style="gap:4px"><h1>Requirements</h1><span class="sm">The rules ${CW.BRAND} checks files against. Review each one before it's used on client files.</span></div></div>
  <div class="chips">${['CA', 'US'].map(k => `<button class="chip ${d === k ? 'on' : ''}" data-act="reqDest" data-k="${k}">${DEST[k]} · ${window.CATALOG.filter(r => r.m.includes(k)).length}</button>`).join('')}<button class="chip ${UI.reqFilter === 'review' ? 'on' : ''}" data-act="reqFilter">Needs review · ${window.CATALOG.filter(r => r.m.includes(d) && !S.reviews[r.id]).length}</button></div>
  <div class="grid2"><div class="main" style="padding:0"><div class="card tablewrap"><table class="t"><thead><tr><th>Requirement</th><th>Applies when</th><th>Provided by</th><th>Review</th></tr></thead><tbody>
  ${list.map(r => { const rv = S.reviews[r.id]; return `<tr><td><b>${esc(r.name)}</b><div class="sm">${esc(r.agency)}${r.link ? ` · <a href="${esc(r.link)}" target="_blank" rel="noopener">Source</a>` : ''}</div></td><td class="ink2">${r.when ? esc(r.when.map(label).join(' or ')) : 'Every shipment'}</td><td class="ink2">${esc(r.owner)}</td><td>${rv ? `<span class="pill ok">${esc(rv.by)} · ${fmtDate(rv.at)}</span>` : `<button class="btn small" data-act="review" data-r="${r.id}">Mark reviewed</button>`}</td></tr>`; }).join('')}
  </tbody></table></div></div>
  <div class="side"><section class="card pad"><h2>Rule changes</h2><p class="sm">Recent changes to watch for. Each links to its source.</p><div class="list" style="margin-top:8px">${CHANGES.filter(c => c.m === d || c.m === 'ALL').map(c => `<div class="li" style="flex-direction:column;gap:4px"><span class="k">${esc(c.when)}</span><span class="t1">${esc(c.title)}</span><span class="t2">${esc(c.text)} <a href="${esc(c.url)}" target="_blank" rel="noopener">Source</a></span></div>`).join('')}</div></section></div></div>`;
}
const CW_ATTR = Object.fromEntries((window.ATTRS || []).map(a => [a[0], a[1].toLowerCase()]));

/* ------------------------------------------------------------------ clients (account layer) */
function clients() {
  return `<div class="page-head"><div class="stack" style="gap:4px"><h1>Clients</h1><span class="sm">The importer account: set up once, used on every file.</span></div><button class="btn primary" data-act="clientModal">Add client</button></div>
  <div class="card tablewrap"><table class="t"><thead><tr><th>Client</th><th>Importer number</th><th>CARM security (CA)</th><th>US bond</th><th>Power of attorney</th><th>Files</th></tr></thead><tbody>
  ${S.clients.map(c => `<tr class="click" data-act="clientModal" data-c="${c.id}"><td><b>${esc(c.name)}</b><div class="sm">${esc(c.email || '')}</div></td><td class="mono">${esc(c.importerNo || '—')}</td><td>${c.carmSecurity ? '<span class="pill ok">On file</span>' : '<span class="pill warn">Not on file</span>'}</td><td>${c.usBond ? '<span class="pill ok">On file</span>' : '<span class="pill">—</span>'}</td><td>${c.poa ? '<span class="pill ok">Signed</span>' : '<span class="pill warn">Missing</span>'}</td><td>${S.files.filter(f => f.clientId === c.id).length}</td></tr>`).join('') || '<tr><td colspan="6" class="empty">No clients yet.</td></tr>'}
  </tbody></table></div>`;
}
function clientModal(id) {
  const c = getClient(id) || {};
  modal(`<h2>${c.id ? 'Edit client' : 'Add client'}</h2><form id="cf" class="form">
    <label class="f wide">Legal name<input class="in" name="name" required value="${esc(c.name || '')}"></label>
    <label class="f">Email<input class="in" type="email" name="email" value="${esc(c.email || '')}"></label>
    <label class="f">Importer number<input class="in" name="importerNo" value="${esc(c.importerNo || '')}" placeholder="BN / RM or IRS / EIN"></label>
    <label class="f"><span><input type="checkbox" name="carmSecurity" ${c.carmSecurity ? 'checked' : ''}> CARM financial security posted</span></label>
    <label class="f"><span><input type="checkbox" name="usBond" ${c.usBond ? 'checked' : ''}> US customs bond on file</span></label>
    <label class="f"><span><input type="checkbox" name="poa" ${c.poa ? 'checked' : ''}> Power of attorney signed</span></label>
    <div class="wide row" style="justify-content:flex-end"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary">Save</button></div></form>`);
  $('#cf').onsubmit = e => { e.preventDefault(); const fd = new FormData(e.target); const o = c.id ? c : { id: uid('c'), createdAt: now() };
    Object.assign(o, { name: fd.get('name'), email: fd.get('email'), importerNo: fd.get('importerNo'), carmSecurity: !!fd.get('carmSecurity'), usBond: !!fd.get('usBond'), poa: !!fd.get('poa') });
    if (!c.id) S.clients.push(o); save(); closeModal(); render(); };
}

/* ------------------------------------------------------------------ settings */
function settings() {
  const h = HEALTH || {};
  return `<div class="page-head"><h1>Settings</h1></div>
  <div class="grid2"><div class="main" style="padding:0">
  <section class="card pad stack"><h2>Brokerage</h2><form class="form" data-form="settings">
    <label class="f">Brokerage name<input class="in" name="brokerName" value="${esc(S.settings.brokerName)}"></label>
    <label class="f">Contact shown to clients<input class="in" name="contact" value="${esc(S.settings.contact)}" placeholder="Phone or email"></label>
    <label class="f">Default USD → CAD rate<input class="in" name="fxUSDCAD" type="number" step="0.0001" value="${esc(S.settings.fxUSDCAD)}"></label>
    <label class="f">US MPF minimum (USD)<input class="in" name="mpfMin" type="number" step="0.01" value="${esc(S.settings.mpfMin)}" placeholder="from CBP for this fiscal year"></label>
    <label class="f">US MPF maximum (USD)<input class="in" name="mpfMax" type="number" step="0.01" value="${esc(S.settings.mpfMax)}" placeholder="from CBP for this fiscal year"></label>
    <div class="wide"><button class="btn primary">Save</button></div></form></section>
  <section class="card pad stack"><h2>Data</h2><div class="row"><button class="btn" data-act="sample">Load sample data</button><button class="btn" data-act="exportJson">Export all data (JSON)</button>${MODE === 'server' ? '<button class="btn" data-act="logout">Sign out</button>' : '<button class="btn" data-act="leaveLocal">Leave local mode</button>'}</div></section>
  </div><div class="side"><section class="card pad stack"><h2>AI model</h2>
    <p>${h.provider && h.provider !== 'none' ? `<span class="pill ${h.live ? 'ok' : 'bad'}">${h.live ? 'Ready' : 'Not ready'}</span> ${esc(h.provider)} · ${esc(h.model || '')}${h.local ? ' · runs on your machine' : ''}` : '<span class="pill warn">No model</span> Facts come from description keywords and CSV documents.'}</p>
    <p class="sm">AI reads documents and descriptions and proposes facts with evidence. The rules turn facts into requirements and costs. AI suggests headings to 6 digits; your team approves the full code. Configure the model in <span class="mono">.env</span> (see README).</p></section></div></div>`;
}

/* ------------------------------------------------------------------ AI read (dissect) */
async function aiRead(p, dest, file, quiet) {
  if (!quiet) toast(HEALTH && HEALTH.provider !== 'none' ? 'Reading the product…' : 'Reading the description…');
  const r = await api('/api/dissect', 'POST', { product: { name: p.name, desc: p.desc }, dest, files: file ? [file] : [] });
  if (!r || r.error) { if (MODE === 'local') { Object.entries(CW.factsFromDescription(p.desc)).forEach(([k, v]) => { if (!p.facts[k]) p.facts[k] = v; }); save(); render(); } return toast(r && r.error ? r.error : 'Read from description'); }
  let n = 0;
  for (const [k, v] of Object.entries(r.facts || {})) { const cur = p.facts[k]; if (!cur || cur.source === 'keywords' || (cur.source === 'ai' && !cur.confirmed)) { p.facts[k] = { ...v, at: now() }; n++; } }
  if (r.headings && r.headings.length) p.aiHeadings = r.headings;
  p.unclear = r.unclear || [];
  save(); render(); if (!quiet || n) toast(r.mode === 'ai' ? `AI proposed ${n} fact${n === 1 ? '' : 's'} with evidence — confirm them` : `${n} fact${n === 1 ? '' : 's'} from description keywords — confirm them`);
}

/* ------------------------------------------------------------------ modal */
function modal(html) { $('#modalBox').innerHTML = html; $('#modal').classList.add('open'); const first = $('#modalBox').querySelector('input,select,textarea,button'); if (first) first.focus(); }
function closeModal() { $('#modal').classList.remove('open'); }
$('#modal').addEventListener('click', e => { if (e.target.id === 'modal') closeModal(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });

function certModal(pid, ruleId) {
  const p = getProduct(pid); const rule = window.CATALOG.find(r => r.id === ruleId); const cur = (p.certs || []).find(c => c.ruleId === ruleId) || {};
  modal(`<h2>${esc(rule.name)}</h2><p class="sm">${esc(rule.plain)}</p><form id="certF" class="form">
    <label class="f wide">Document or reference<input class="in" name="name" value="${esc(cur.name || '')}" placeholder="e.g. Test report SZ-2026-1182"></label>
    <label class="f">Expires<input class="in" type="date" name="expires" value="${esc(cur.expires || '')}"></label>
    <label class="f"><span><input type="checkbox" name="verified" ${cur.verified !== false ? 'checked' : ''}> I checked it covers this product</span></label>
    <div class="wide row" style="justify-content:space-between">${cur.ruleId ? '<button type="button" class="btn" data-act="certRemove">Remove</button>' : '<span></span>'}<div class="row"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary">Save</button></div></div></form>`);
  $('#certF').onsubmit = e => { e.preventDefault(); const fd = new FormData(e.target); p.certs = (p.certs || []).filter(c => c.ruleId !== ruleId);
    p.certs.push({ ...cur, ruleId, name: fd.get('name') || rule.name, expires: fd.get('expires'), verified: !!fd.get('verified'), by: cur.by || who(), at: cur.at || now() }); save(); closeModal(); render(); };
  ACT.certRemove = () => { p.certs = (p.certs || []).filter(c => c.ruleId !== ruleId); save(); closeModal(); render(); };
}
function packModal(f) {
  const p = getProduct(f.productId), c = getClient(f.clientId) || {}, sup = supplierOf(f) || {}; const inv = (f.ex || {}).inv || {}; const a = p.approved && p.approved[f.dest];
  const fld = (label, v) => `<div class="fld ${v ? '' : 'miss'}"><span>${label}</span><span>${esc(v || 'Empty')}</span></div>`;
  modal(`<div class="between noprint"><h2>${f.dest === 'CA' ? 'Canada Customs Invoice' : 'Entry data'} · preview</h2><div class="row"><button class="btn small" data-act="print">Print</button><button class="btn small" data-act="closeModal">Close</button></div></div>
  <div class="paper"><div class="between" style="border-bottom:2px solid var(--ink);padding-bottom:10px"><b>${f.dest === 'CA' ? 'Canada Customs Invoice' : 'Commercial invoice data'}</b><span class="k">${esc(f.id)}</span></div>
  <div class="fgrid" style="margin-top:12px">${fld('Vendor', sup.name)}${fld('Date of direct shipment', f.shipDate || '')}${fld('Consignee', c.name || inv.consignee)}${fld('Other references', inv.ref || f.id)}${fld('Purchaser (if not consignee)', 'Same as consignee')}${fld('Country of transhipment', f.facts && f.facts.transship ? (f.facts.transship.value === false ? 'None' : f.transitCountry || '') : '')}${fld('Country of origin', country(f.origin))}${fld('Terms of sale', f.incoterm || inv.incoterm)}${fld('Currency', f.currency)}${fld('Number of packages', CW.compareDocs(f.ex || {}).mismatches.some(m => m.key === 'cartons') ? '' : inv.cartons || ((f.ex || {}).pl || {}).cartons)}</div>
  <table class="t" style="margin-top:12px"><thead><tr><th>Description</th><th>Tariff code</th><th>Quantity</th><th>Value</th></tr></thead><tbody><tr><td>${esc(inv.desc || p.desc)}</td><td class="mono">${esc(a ? a.code : 'Added after approval')}</td><td class="${CW.compareDocs(f.ex || {}).mismatches.some(m => m.key === 'qty') ? 'bad' : ''}">${esc(inv.qty || f.units)}</td><td>${esc(inv.value || (f.currency + ' ' + f.value))}</td></tr></tbody></table></div>`);
}

/* ------------------------------------------------------------------ actions */
const ACT = {
  go: el => { location.hash = el.dataset.h; },
  authMode: (el, e) => { e.preventDefault(); authScreen(el.dataset.m); },
  tryLocal: (el, e) => { e.preventDefault(); localStorage.setItem('cw2-local', '1'); MODE = 'local'; S = normalize(JSON.parse(localStorage.getItem('cw2') || 'null')); if (!S.files.length) loadSample(); location.hash = '#/inbox'; render(); },
  leaveLocal: () => { localStorage.removeItem('cw2-local'); location.reload(); },
  logout: async () => { await api('/api/auth/logout', 'POST', {}); location.reload(); },
  inboxTab: el => { UI.inboxTab = el.dataset.k; render(); },
  newFile: () => newFileModal(),
  closeModal: () => closeModal(),
  sample: () => { loadSample(); save(); render(); toast('Sample data loaded'); },
  link: async el => {
    if (MODE !== 'server') return toast('Client links need an account (they live on your server).');
    const r = await api('/api/links', 'POST', { fileId: el.dataset.f, audience: el.dataset.a });
    if (r.error) return toast(r.error);
    const f = getFile(el.dataset.f); log(f, `${el.dataset.a === 'client' ? 'Client' : 'Factory'} link copied`); save();
    copy(location.origin + r.url, `${el.dataset.a === 'client' ? 'Client' : 'Factory'} link copied. Send it by email or WhatsApp.`);
  },
  answer: el => setFact(el.dataset, JSON.parse(el.dataset.v)),
  confirmFact: el => { const host = hostFor(el.dataset); const q = CW.Q[el.dataset.q]; if (host && host.facts[q.sets]) { host.facts[q.sets].confirmed = true; host.facts[q.sets].confirmedBy = who(); save(); render(); } },
  aiRead: el => aiRead(getProduct(el.dataset.p), el.dataset.d),
  certModal: el => certModal(el.dataset.p, el.dataset.r),
  unapprove: el => { const p = getProduct(el.dataset.p); delete p.approved[el.dataset.d]; save(); render(); },
  fixReq: el => { const f = getFile(el.dataset.f); const p = getProduct(f.productId); const items = toFix(f, p, supplierOf(f)).filter(x => x.who === el.dataset.w); if (!items.length) return toast(`Nothing to ask the ${el.dataset.w}`); const t = CW.fixRequest(f, p, items); copy(el.dataset.w === 'factory' ? `${t.en}\n\n${t.zh}` : t.en, 'Request copied (English' + (el.dataset.w === 'factory' ? ' + 中文' : '') + ')'); log(f, `Fix request copied for the ${el.dataset.w}`); save(); },
  export: el => doExport(getFile(el.dataset.f)),
  exportCsv: el => { const f = getFile(el.dataset.f); download(`${f.id}-entry-data.csv`, entryCsv(f), 'text/csv'); log(f, 'Entry data exported (CSV)'); save(); },
  pack: el => packModal(getFile(el.dataset.f)),
  print: () => window.print(),
  shareCost: el => { const f = getFile(el.dataset.f); const txt = document.querySelector('.side .card').innerText; copy(`Landed cost estimate for ${f.id}\n\n${txt}`, 'Estimate copied'); },
  reqDest: el => { UI.reqDest = el.dataset.k; render(); },
  reqFilter: () => { UI.reqFilter = UI.reqFilter === 'review' ? '' : 'review'; render(); },
  review: el => { S.reviews[el.dataset.r] = { by: who(), at: now() }; save(); render(); },
  clientModal: el => clientModal(el.dataset.c),
  exportJson: () => download('clearway-data.json', JSON.stringify(S, null, 1), 'application/json'),
};
function hostFor(d) { const q = CW.Q[d.q]; const p = getProduct(d.p); const f = d.f ? getFile(d.f) : null; const sup = (p.suppliers || []).find(s => s.id === d.s) || (f && supplierOf(f)); return q.layer === 'product' ? p : q.layer === 'supplier' ? sup : f; }
function setFact(d, value) {
  const q = CW.Q[d.q]; const host = hostFor(d); if (!host) return toast(q.layer === 'shipment' ? 'Shipment questions are answered inside a file' : 'No factory on this product yet');
  host.facts = host.facts || {}; host.facts[q.sets] = { value, source: 'broker', by: who(), at: now(), confirmed: true };
  if (d.f) { const f = getFile(d.f); f.updatedAt = now(); log(f, `Answered: ${q.en}`); }
  save(); render(); const el = document.getElementById('q-' + d.q); if (el) el.scrollIntoView({ block: 'nearest' });
}
document.addEventListener('click', e => { const a = e.target.closest('[data-act]'); if (!a || !ACT[a.dataset.act]) return; if (a.tagName === 'A' && a.dataset.act !== 'go') e.preventDefault(); ACT[a.dataset.act](a, e); });
document.addEventListener('change', async e => {
  const el = e.target; const k = el.dataset && el.dataset.change; if (!k) return;
  if (k === 'answerSel') return setFact(el.dataset, el.value);
  if (k === 'cost') { const f = getFile(el.dataset.f); f.cost = f.cost || {}; f.cost[el.dataset.k] = el.value === '' ? '' : Number(el.value); save(); return render(); }
  if (k === 'upload') { const f = getFile(el.dataset.f); const file = el.files[0]; if (!file) return; const data = await readFile(file); toast('Reading ' + file.name + '…');
    const r = await api('/api/extract', 'POST', { slot: el.dataset.slot, file: data, product: { name: (getProduct(f.productId) || {}).name }, dest: f.dest });
    f.docs = f.docs || {}; f.ex = f.ex || {}; f.docs[el.dataset.slot] = { name: file.name, at: now(), by: who(), source: r.source };
    if (r.ex) f.ex[el.dataset.slot] = r.ex; f.updatedAt = now(); log(f, `Uploaded the ${DOCS[el.dataset.slot]}${r.ex ? '' : ' (not read' + (r.note ? ': ' + r.note : '') + ')'}`); save(); render(); toast(r.ex ? 'Read ' + file.name : (r.note || r.error || 'Stored')); return; }
  if (k === 'aiFile') { const file = el.files[0]; if (!file) return; aiRead(getProduct(el.dataset.p), el.dataset.d, await readFile(file)); }
});
document.addEventListener('submit', e => {
  const fm = e.target.dataset && e.target.dataset.form; if (!fm) return; e.preventDefault(); const fd = Object.fromEntries(new FormData(e.target));
  if (fm === 'settings') { Object.assign(S.settings, { brokerName: fd.brokerName, contact: fd.contact, fxUSDCAD: Number(fd.fxUSDCAD) || '', mpfMin: fd.mpfMin === '' ? '' : Number(fd.mpfMin), mpfMax: fd.mpfMax === '' ? '' : Number(fd.mpfMax) }); save(); render(); toast('Saved'); }
  if (fm === 'approve') { const p = getProduct(e.target.dataset.p); const d = e.target.dataset.d; const code = fd.code.trim();
    if (!/^\d{4}\.?\d{2}/.test(code)) return toast('Enter the full tariff code');
    const known = CW.KNOWN_RATES[d] && CW.KNOWN_RATES[d][code];
    p.approved = p.approved || {}; p.approved[d] = { code, rate: fd.rate !== '' ? Number(fd.rate) : known != null ? known : '', by: who(), at: now() };
    S.files.filter(f => f.productId === p.id && f.dest === d).forEach(f => log(f, `Classification approved: ${code}`));
    save(); render(); toast('Approved. Repeat shipments of this product reuse it.'); }
});
document.addEventListener('input', e => { if (e.target.dataset && e.target.dataset.actInput === 'rateHint') { const form = e.target.form; const d = form.dataset.d; const known = CW.KNOWN_RATES[d] && CW.KNOWN_RATES[d][e.target.value.trim()]; if (known != null && !form.rate.value) form.rate.value = known; } });

/* ------------------------------------------------------------------ export */
function entryCsv(f) {
  const p = getProduct(f.productId), c = getClient(f.clientId) || {}, a = (p.approved || {})[f.dest] || {}, inv = (f.ex || {}).inv || {}, sup = supplierOf(f) || {};
  const rows = [['file', 'importer', 'importer_number', 'destination', 'mode', 'port_of_loading', 'port_of_arrival', 'vendor', 'country_of_origin', 'description', 'tariff_code', 'duty_rate_pct', 'quantity', 'value', 'currency', 'terms_of_sale', 'approved_by', 'approved_at'],
    [f.id, c.name, c.importerNo || '', f.dest, f.mode, f.pol || '', f.pod || '', sup.name || '', f.origin, inv.desc || p.desc, a.code || '', a.rate, inv.qty || f.units, f.value, f.currency, f.incoterm || inv.incoterm || '', a.by || '', a.at ? new Date(a.at).toISOString() : '']];
  return rows.map(r => r.map(v => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`).join(',')).join('\n');
}
function doExport(f) {
  const p = getProduct(f.productId); const sup = supplierOf(f);
  f.snapshot = { at: now(), by: who(), approved: p.approved[f.dest], facts: CW.factValues(p, f, sup), requirements: CW.requirements(p, { dest: f.dest, shipment: f, supplier: sup }).map(r => ({ id: r.id, status: r.status })), lane: CW.laneChecks(p, { dest: f.dest, origin: f.origin, shipment: f, supplier: sup }).map(x => x.title) };
  f.exported = true; f.updatedAt = now(); log(f, 'Approved and exported. Snapshot of facts, rules and code saved for the record.');
  download(`${f.id}-entry-data.csv`, entryCsv(f), 'text/csv'); save(); render(); toast('Exported. Import the CSV into your filing software.');
}

/* ------------------------------------------------------------------ sample data */
function loadSample() {
  const t = now(), day = 864e5;
  const c1 = { id: 'c_maple', name: 'Maple & Co. Home Goods', email: 'ops@maple.example', importerNo: '123456789RM0001 (sample)', carmSecurity: true, poa: true, createdAt: t };
  const c2 = { id: 'c_oak', name: 'Little Oak Toys', email: 'hello@littleoak.example', importerNo: '987654321RM0001 (sample)', carmSecurity: true, poa: true, createdAt: t };
  const c3 = { id: 'c_glow', name: 'Glow Lab Skincare', email: 'team@glowlab.example', importerNo: '', carmSecurity: false, poa: false, createdAt: t };
  const fact = (v, s, extra) => Object.assign({ value: v, source: s, at: t - day }, extra || {});
  const p1 = { id: 'p_scale', clientId: c1.id, name: 'Bluetooth kitchen scale', desc: 'Smart kitchen scale with LED display, Bluetooth to a phone app, runs on 2 AAA batteries', createdAt: t,
    facts: { electrical: fact(true, 'client'), power: fact('batteries', 'factory'), batteryType: fact('alkaline', 'factory'), radio: fact(true, 'client'), consumer: fact(true, 'client'), children: fact(false, 'client'), chemical: fact(false, 'factory'), medical: fact(false, 'client') },
    suppliers: [{ id: 's_luxin', name: 'Shenzhen Luxin Electronics', facts: { origin: fact('CN', 'factory'), partsAbroad: fact(false, 'factory') } }],
    certs: [{ ruleId: 'ca-bilingual', name: 'Bilingual label artwork v3', by: 'client', at: t - 5 * day, verified: true }], approved: {} };
  const p2 = { id: 'p_puzzle', clientId: c2.id, name: 'Wooden puzzle, 24 pieces', desc: 'Wooden jigsaw puzzle for children aged 3+, 24 pieces, water-based paint', createdAt: t,
    facts: { electrical: fact(false, 'client'), children: fact(true, 'client'), foodContact: fact(false, 'client'), cosmetic: fact(false, 'client'), textile: fact(false, 'client'), food: fact(false, 'client'), wood: fact(true, 'factory'), chemical: fact(false, 'factory'), medical: fact(false, 'client'), consumer: fact(true, 'client'), material: fact('wood', 'factory') },
    suppliers: [{ id: 's_hcm', name: 'Saigon Woodcraft Co.', facts: { origin: fact('VN', 'factory'), partsAbroad: fact(false, 'factory') } }], certs: [], approved: { CA: { code: '9503.00.00.00', rate: 0, by: 'Jas Singh (sample)', at: t - 40 * day } } };
  p2.certs = CW.requirements(p2, { dest: 'CA' }).filter(r => r.kind === 'cert').map(r => ({ ruleId: r.id, name: r.name + ' (sample)', expires: new Date(t + 200 * day).toISOString().slice(0, 10), verified: true, by: 'factory', at: t - 30 * day }));
  const p3 = { id: 'p_serum', clientId: c3.id, name: 'Vitamin C serum, 30 ml', desc: 'Vitamin C face serum in 30 ml glass dropper bottles', createdAt: t, facts: CW.factsFromDescription('Vitamin C face serum in 30 ml glass dropper bottles'), suppliers: [{ id: 's_seoul', name: 'Seoul Skin Labs', facts: { origin: fact('KR', 'broker') } }], certs: [], approved: {} };
  const ex1 = { inv: { desc: 'Smart kitchen scale with LED display (Bluetooth)', qty: '1200', cartons: '100', weight: '594 kg', value: 'USD 11400.00', incoterm: 'FOB Shenzhen', consignee: 'Maple & Co. Home Goods Ltd', origin: 'China', hs: '8423.10.00' },
    pl: { desc: 'Kitchen scale', qty: '1150', cartons: '100', weight: '594 kg', consignee: 'Maple & Co. Home Goods Ltd', hs: '8517.62' },
    bl: { desc: 'KITCHEN SCALES', cartons: '100', weight: '594 KGS', consignee: 'Maple & Co. Home Goods Ltd', origin: 'China' } };
  const ex2 = { inv: { desc: 'Wooden puzzle 24 pcs', qty: '3000', cartons: '125', weight: '820 kg', value: 'USD 7500.00', incoterm: 'FOB Ho Chi Minh City', consignee: 'Little Oak Toys Inc.', origin: 'Vietnam', hs: '9503.00' },
    pl: { desc: 'Wooden puzzle', qty: '3000', cartons: '125', weight: '820 kg', consignee: 'Little Oak Toys Inc.' }, bl: { desc: 'WOODEN PUZZLES', cartons: '125', weight: '820 KGS', consignee: 'Little Oak Toys Inc.' } };
  const docs = by => ({ inv: { name: 'commercial-invoice.pdf', at: t - day, by }, pl: { name: 'packing-list.pdf', at: t - day, by }, bl: { name: 'bill-of-lading.pdf', at: t - day, by } });
  const files = [
    { id: 'SH-1047', clientId: c1.id, productId: p1.id, supplierId: 's_luxin', origin: 'CN', dest: 'CA', mode: 'Ocean', pol: 'Yantian', pod: 'Vancouver', units: 1200, value: 11400, currency: 'USD', incoterm: 'FOB Shenzhen', docs: docs('factory'), ex: ex1, facts: {}, cost: { freightIntl: 2500, freightInland: 1150, brokerFee: 275 }, createdAt: t - 2 * day, updatedAt: t - 600e3, activity: [{ at: t - day, text: 'Factory uploaded 3 documents (sample)', by: 'Luxin Electronics' }] },
    { id: 'SH-1063', clientId: c2.id, productId: p2.id, supplierId: 's_hcm', origin: 'VN', dest: 'CA', mode: 'Ocean', pol: 'Cat Lai', pod: 'Vancouver', units: 3000, value: 7500, currency: 'USD', incoterm: 'FOB Ho Chi Minh City', docs: docs('client'), ex: ex2, facts: { transship: fact(false, 'client'), special: fact('none', 'client') }, cost: { freightIntl: 1900, brokerFee: 275 }, createdAt: t - 3 * day, updatedAt: t - 3600e3, activity: [{ at: t - day, text: 'Client uploaded 3 documents (sample)', by: 'Little Oak Toys' }] },
    { id: 'SH-1069', clientId: c3.id, productId: p3.id, supplierId: 's_seoul', origin: 'KR', dest: 'CA', mode: 'Air', pol: 'Incheon', pod: 'Toronto Pearson', units: 2400, value: 9600, currency: 'USD', incoterm: 'FCA Incheon', docs: {}, ex: {}, facts: {}, cost: {}, createdAt: t - day, updatedAt: t - 2 * day, activity: [] },
    { id: 'SH-1042', clientId: c2.id, productId: p2.id, supplierId: 's_hcm', origin: 'VN', dest: 'CA', mode: 'Ocean', pol: 'Cat Lai', pod: 'Vancouver', units: 2000, value: 5000, currency: 'USD', incoterm: 'FOB Ho Chi Minh City', docs: docs('client'), ex: ex2, facts: { transship: fact(false, 'client'), special: fact('none', 'client') }, cost: {}, exported: true, createdAt: t - 20 * day, updatedAt: t - 9 * day, activity: [{ at: t - 9 * day, text: 'Approved and exported (sample)', by: 'Jas Singh' }] },
  ];
  S.clients = [c1, c2, c3]; S.products = [p1, p2, p3]; S.files = files; S.seq = 1070;
  if (!S.settings.brokerName) S.settings.brokerName = 'Northline Customs (sample)';
}

boot();
