/* Client and factory page: answer the broker's questions and upload documents. No account needed. */
'use strict';
const token = location.pathname.split('/')[2];
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let V = null, LANG = /^zh/i.test(navigator.language || '') ? 'zh' : 'en', BUSY = false;
const T = {
  en: { title: 'Documents for your shipment', sub: n => `${n} questions left. Your broker sees each answer as you go. No account needed.`, done: 'All done. Your broker has everything they asked for.', q: 'About the product', docs: 'Shipping documents', certs: 'Certificates', check: 'One thing to check', upload: 'Upload', replace: 'Replace', add: 'Take a photo or choose a file', uploaded: 'Uploaded', which: (l, a) => `Your documents disagree on the ${l}: ${a}. Which is right?`, unsure: 'Not sure', why: 'Why we ask', change: 'Change', save: 'Save', reading: 'Uploading…', contact: c => `Questions? Contact your broker${c ? ': ' + c : ''}.`, factoryNote: 'Questions for the factory', expired: 'This link is not valid any more.' },
  zh: { title: '货件单据', sub: n => `还有 ${n} 个问题。您的报关行会实时看到每个回答，无需注册账号。`, done: '已全部完成。报关行已收到所需的全部信息。', q: '产品信息', docs: '运输单据', certs: '证书', check: '需要确认', upload: '上传', replace: '替换', add: '拍照或选择文件', uploaded: '已上传', which: (l, a) => `您的单据中${l}不一致：${a}。哪个是正确的？`, unsure: '不确定', why: '为什么要问', change: '修改', save: '保存', reading: '正在上传…', contact: c => `如有疑问，请联系报关行${c ? '：' + c : ''}。`, factoryNote: '请工厂回答的问题', expired: '此链接已失效。' },
};
const FIELD_ZH = { qty: '数量', cartons: '箱数', weight: '毛重', hs: 'HS编码', consignee: '收货人', value: '金额', incoterm: '贸易条款', origin: '原产国' };
const DOC_ZH = { inv: '商业发票', pl: '装箱单', bl: '提单或空运单' };
const COUNTRIES = { CN: 'China 中国', VN: 'Vietnam 越南', TW: 'Taiwan 台湾', HK: 'Hong Kong 香港', TH: 'Thailand 泰国', MY: 'Malaysia 马来西亚', ID: 'Indonesia 印度尼西亚', KH: 'Cambodia 柬埔寨', BD: 'Bangladesh 孟加拉国', IN: 'India 印度', KR: 'South Korea 韩国', JP: 'Japan 日本', TR: 'Türkiye 土耳其', MX: 'Mexico 墨西哥', US: 'United States 美国', CA: 'Canada 加拿大', DE: 'Germany 德国', IT: 'Italy 意大利', PT: 'Portugal 葡萄牙', PL: 'Poland 波兰', GB: 'United Kingdom 英国' };
const t = () => T[LANG];

async function load() {
  const r = await fetch('/api/portal/' + token); const j = await r.json();
  if (!r.ok) { $('#root').innerHTML = `<div class="wrap"><div class="card pad"><h1 style="font-size:22px">${esc(j.error || t().expired)}</h1></div></div>`; return; }
  V = j; render();
}
async function post(action, body) {
  if (BUSY) return; BUSY = true;
  try { const r = await fetch(`/api/portal/${token}/${action}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); const j = await r.json(); if (!r.ok) toast(j.error || 'Error'); else { V = j; render(); } }
  catch (e) { toast(e.message); } finally { BUSY = false; }
}
function toast(m) { const el = $('#toast'); el.textContent = m; el.classList.add('show'); setTimeout(() => el.classList.remove('show'), 2400); }
const readFile = file => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res({ name: file.name, type: file.type || '', data: String(r.result).split(',')[1] }); r.onerror = rej; r.readAsDataURL(file); });

function render() {
  const L = t();
  const open = V.questions.filter(q => !q.answered);
  const lab = (o) => LANG === 'zh' ? o.zh : o.en;
  const q = x => {
    const cur = x.options ? (x.options.find(o => o.value === x.value) || null) : null;
    let input;
    if (x.options) input = `<div class="opts">${x.options.map(o => `<button class="opt ${x.value === o.value ? 'on' : ''}" data-q="${x.id}" data-v='${esc(JSON.stringify(o.value))}'>${esc(lab(o))}</button>`).join('')}</div>`;
    else if (x.select === 'country') input = `<select class="in" data-qsel="${x.id}"><option value="">—</option>${Object.entries(COUNTRIES).map(([k, n]) => `<option value="${k}" ${x.value === k ? 'selected' : ''}>${n}</option>`).join('')}</select>`;
    else input = `<div class="row"><input class="in" style="flex:1" data-qtext="${x.id}" value="${esc(x.value || '')}"><button class="btn small" data-qsave="${x.id}">${L.save}</button></div>`;
    return `<div class="q ${!x.answered && x.id === (open[0] || {}).id ? 'next' : ''}"><div class="between"><span style="font-weight:600">${esc(LANG === 'zh' ? x.zh : x.en)}</span>${x.answered ? `<span class="answer">${esc(cur ? lab(cur) : COUNTRIES[x.value] || x.value)}</span>` : ''}</div>${input}${x.why ? `<p class="sm">${L.why}: ${esc(x.why)}</p>` : ''}</div>`;
  };
  $('#root').innerHTML = `<div class="bar"><b style="font-family:var(--head);font-size:17px">${esc(V.broker)}</b><div class="lang" role="group" aria-label="Language"><button class="${LANG === 'en' ? 'on' : ''}" data-lang="en">EN</button><button class="${LANG === 'zh' ? 'on' : ''}" data-lang="zh">中文</button></div></div>
  <div class="wrap">
    <div class="stack" style="gap:6px"><h1 style="font-size:26px">${L.title}</h1><p class="ink2" style="font-size:14px">${esc(V.file.client)} · ${esc(V.product ? V.product.name : '')} · Ref ${esc(V.file.id)}</p><p class="sm">${open.length ? L.sub(open.length) : L.done}</p></div>
    ${V.mismatches.length ? `<section class="card pad stack" style="background:#FDF7EE;border-color:#F1DDBD"><h2>${L.check}</h2>${V.mismatches.map(m => { const vals = [...new Set(Object.values(m.vals).filter(Boolean))]; const lbl = LANG === 'zh' ? (FIELD_ZH[m.key] || m.label) : m.label.toLowerCase(); const where = Object.entries(m.vals).filter(([, v]) => v).map(([d, v]) => `${LANG === 'zh' ? DOC_ZH[d] : { inv: 'invoice', pl: 'packing list', bl: 'bill of lading' }[d]} ${v}`).join(', ');
      return `<p style="font-size:14px">${esc(L.which(lbl, where))}</p><div class="opts">${vals.map(v => `<button class="opt" data-mm="${m.key}" data-v="${esc(v)}">${esc(v)}</button>`).join('')}<button class="opt" data-mm="${m.key}" data-v="unsure">${L.unsure}</button></div>`; }).join('')}</section>` : ''}
    ${V.questions.length ? `<section class="stack"><h2>${V.audience === 'factory' ? L.factoryNote : L.q}</h2>${[...open, ...V.questions.filter(x => x.answered)].map(q).join('')}</section>` : ''}
    <section class="card pad stack"><h2>${L.docs}</h2>${V.docs.map(d => `<label class="slot ${d.file ? 'done' : ''}"><span class="stack" style="gap:2px"><b>${esc(LANG === 'zh' ? DOC_ZH[d.slot] : d.name)}</b><span class="sm">${d.file ? esc(d.file) : L.add}</span></span><b class="sm">${d.file ? L.replace : L.upload}</b><input type="file" hidden accept=".pdf,.csv,.txt,.png,.jpg,.jpeg,.webp" data-slot="${d.slot}"></label>`).join('')}</section>
    ${V.certs.length ? `<section class="card pad stack"><h2>${L.certs}</h2>${V.certs.map(c => `<label class="slot ${c.uploaded || c.status === 'on-file' ? 'done' : ''}"><span class="stack" style="gap:2px"><b>${esc(c.name)}</b><span class="sm">${c.uploaded || c.status === 'on-file' ? L.uploaded : esc(c.plain)}</span></span><b class="sm">${c.uploaded ? L.replace : L.upload}</b><input type="file" hidden accept=".pdf,.png,.jpg,.jpeg,.webp" data-slot="cert:${c.id}"></label>`).join('')}</section>` : ''}
    <p class="sm" style="text-align:center">${esc(L.contact(V.contact))}</p>
  </div>`;
}
document.addEventListener('click', e => {
  const l = e.target.closest('[data-lang]'); if (l) { LANG = l.dataset.lang; document.documentElement.lang = LANG === 'zh' ? 'zh-CN' : 'en'; return render(); }
  const o = e.target.closest('[data-q]'); if (o) return post('answer', { id: o.dataset.q, value: JSON.parse(o.dataset.v) });
  const m = e.target.closest('[data-mm]'); if (m) return post('resolve', { key: m.dataset.mm, value: m.dataset.v });
  const s = e.target.closest('[data-qsave]'); if (s) { const inp = document.querySelector(`[data-qtext="${s.dataset.qsave}"]`); if (inp.value.trim()) post('answer', { id: s.dataset.qsave, value: inp.value.trim() }); }
});
document.addEventListener('change', async e => {
  const el = e.target;
  if (el.dataset.qsel) return el.value && post('answer', { id: el.dataset.qsel, value: el.value });
  if (el.dataset.slot && el.files && el.files[0]) { toast(t().reading); const f = await readFile(el.files[0]); post('upload', { slot: el.dataset.slot, file: f }); }
});
load();
