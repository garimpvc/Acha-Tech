// Acha Tech — painel. Lê data.enc.json (criptografado pelo robô) e mostra os resultados.
const TZ = 'America/Sao_Paulo';
const STORE_KEY = 'achatech.pw';
const $ = (sel) => document.querySelector(sel);

const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const safeUrl = (u) => {
  try {
    const url = new URL(u);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : '#';
  } catch {
    return '#';
  }
};
// imagens: http(s) ou imagem embutida (usada só na demonstração)
const safeImg = (u) => (/^data:image\/(png|jpeg|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(String(u)) ? u : safeUrl(u));
const brl = (v) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v || 0);
const compact = (v) => new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 }).format(v || 0);
const dayKey = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const hhmm = (iso) => new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
const dateTime = (iso) =>
  new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
const shortDate = (key) => {
  const [, m, d] = key.split('-');
  return `${d}/${m}`;
};
const ago = (iso) => {
  if (!iso) return 'nunca';
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (min < 1) return 'agora';
  if (min < 60) return `há ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `há ${h} h`;
  return `há ${Math.round(h / 24)} d`;
};

// ---------- Criptografia (mesmo formato do robô) ----------
const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function decrypt(sealed, password) {
  const enc = new TextEncoder();
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: b64(sealed.salt), iterations: sealed.iter, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt'],
  );
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64(sealed.iv) }, key, b64(sealed.ct));
  return JSON.parse(new TextDecoder().decode(pt));
}

// ---------- Ícones ----------
const I = {
  painel: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="9" rx="2"/><rect x="14" y="3" width="7" height="5" rx="2"/><rect x="14" y="12" width="7" height="9" rx="2"/><rect x="3" y="16" width="7" height="5" rx="2"/></svg>',
  produtos: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 7h12l-1 13H7L6 7Z"/><path d="M9 7a3 3 0 0 1 6 0"/></svg>',
  disparos: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m22 2-7 20-4-9-9-4 20-7Z"/><path d="M22 2 11 13"/></svg>',
  canais: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/></svg>',
  ajustes: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/></svg>',
};
const ROUTES = [
  { id: 'painel', label: 'Painel' },
  { id: 'produtos', label: 'Produtos' },
  { id: 'disparos', label: 'Disparos' },
  { id: 'canais', label: 'Canais' },
  { id: 'ajustes', label: 'Ajustes' },
];

const ui = { period: 7, niche: 'todos', sort: 'index', query: '' };
let state = null;
let password = null;

// ---------- Inicialização ----------
async function fetchSealed() {
  const res = await fetch(`data.enc.json?t=${Date.now()}`, { cache: 'no-store' });
  if (res.status === 404) throw Object.assign(new Error('Ainda não há dados: o robô não fez a primeira rodada. Volte em alguns minutos.'), { soft: true });
  if (!res.ok) throw new Error(`Não consegui carregar os dados (HTTP ${res.status}).`);
  return res.json();
}

async function load(pw) {
  const sealed = await fetchSealed();
  try {
    return await decrypt(sealed, pw);
  } catch {
    throw new Error('Senha incorreta.');
  }
}

function showLogin(message) {
  $('#loading').hidden = true;
  $('#app').hidden = true;
  $('#login').hidden = false;
  const err = $('#login-error');
  err.hidden = !message;
  err.textContent = message || '';
  setTimeout(() => $('#password').focus(), 50);
}

async function start() {
  let saved = null;
  try {
    saved = localStorage.getItem(STORE_KEY);
  } catch {}
  if (!saved) return showLogin();
  try {
    state = await load(saved);
    password = saved;
    enterApp();
  } catch (e) {
    showLogin(e.soft ? e.message : null);
  }
}

$('#login-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const btn = $('#login-btn');
  const pw = $('#password').value;
  btn.disabled = true;
  btn.textContent = 'Entrando…';
  try {
    state = await load(pw);
    password = pw;
    try {
      if ($('#remember').checked) localStorage.setItem(STORE_KEY, pw);
      else localStorage.removeItem(STORE_KEY);
    } catch {}
    enterApp();
  } catch (e) {
    showLogin(e.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Entrar';
  }
});

$('#logout').addEventListener('click', logout);
function logout() {
  try {
    localStorage.removeItem(STORE_KEY);
  } catch {}
  state = null;
  password = null;
  $('#password').value = '';
  showLogin();
}

$('#refresh').addEventListener('click', async () => {
  const b = $('#refresh');
  b.classList.add('spin');
  try {
    state = await load(password);
    render();
  } catch (e) {
    alert(e.message);
  } finally {
    b.classList.remove('spin');
  }
});

function enterApp() {
  $('#login').hidden = true;
  $('#loading').hidden = true;
  $('#app').hidden = false;
  const nav = ROUTES.map((r) => `<button class="tab" data-route="${r.id}">${I[r.id]}<span>${r.label}</span></button>`).join('');
  $('#nav').innerHTML = nav;
  $('#tabbar').innerHTML = nav;
  document.querySelectorAll('[data-route]').forEach((b) => b.addEventListener('click', () => (location.hash = b.dataset.route)));
  render();
}

window.addEventListener('hashchange', () => state && render());

function route() {
  const id = location.hash.replace('#', '');
  return ROUTES.some((r) => r.id === id) ? id : 'painel';
}

function render() {
  const r = route();
  document.querySelectorAll('[data-route]').forEach((b) => (b.dataset.route === r ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
  $('#demo-banner').hidden = !state.demo;
  const views = { painel: viewPainel, produtos: viewProdutos, disparos: viewDisparos, canais: viewCanais, ajustes: viewAjustes };
  const titles = { painel: 'Painel', produtos: 'Produtos', disparos: 'Disparos', canais: 'Canais', ajustes: 'Ajustes' };
  $('#page-title').textContent = titles[r];
  $('#page-eyebrow').textContent = r === 'painel' ? greeting() : `Atualizado ${ago(state.lastRunAt)}`;
  $('#view').innerHTML = views[r]();
  bind(r);
  if (r !== lastRoute) window.scrollTo({ top: 0 });
  lastRoute = r;
}
let lastRoute = null;

function greeting() {
  const h = Number(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
  const g = h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
  return `${g} · atualizado ${ago(state.lastRunAt)}`;
}

// ---------- Status geral ----------
function robotStatus() {
  const h = state.health || {};
  if (!h.telegram?.ok) return { cls: 'warn', title: 'Aguardando configuração', text: 'Conecte o Telegram na aba Canais.' };
  if (state.paused?.telegram) return { cls: 'bad', title: 'Postagem pausada', text: state.paused.reason || 'Mande /retomar para o bot.' };
  if (!state.telegram?.channelId) return { cls: 'warn', title: 'Falta conectar o canal', text: 'Adicione o bot como administrador do seu canal no Telegram.' };
  const pend = (state.queue || []).filter((m) => m.status === 'pendente').length;
  if (!h.shopee?.ok) {
    return pend
      ? { cls: 'good', title: 'Robô ativo · modo manual', text: `${pend} link(s) seu(s) na fila${state.schedule?.nextPostAt ? ` · próximo por volta de ${hhmm(state.schedule.nextPostAt)}` : ''}` }
      : { cls: 'warn', title: 'Robô ativo · fila vazia', text: 'Cole links de afiliado da Shopee no bot para ele postar.' };
  }
  const next = state.schedule?.nextPostAt ? `próximo post por volta de ${hhmm(state.schedule.nextPostAt)}` : 'posta na próxima rodada dentro da janela';
  return { cls: 'good', title: 'Robô ativo', text: next };
}

// ---------- Painel ----------
function periodKeys(n) {
  const keys = [];
  const now = Date.now();
  const startOffset = n === 1 ? 1 : 0; // "Ontem" = só o dia anterior
  const count = n === 1 ? 1 : n;
  for (let i = count - 1 + startOffset; i >= startOffset; i--) keys.push(dayKey(new Date(now - i * 86400000)));
  return keys;
}

function viewPainel() {
  const st = robotStatus();
  const keys = periodKeys(ui.period);
  const days = state.reports?.days || {};
  const sum = keys.reduce(
    (a, k) => {
      const d = days[k];
      if (!d) return a;
      a.commission += d.commission;
      a.pending += d.pendingCommission;
      a.orders += d.orders;
      a.app += d.appCommission;
      a.appOrders += d.appOrders;
      return a;
    },
    { commission: 0, pending: 0, orders: 0, app: 0, appOrders: 0 },
  );
  const keySet = new Set(keys);
  const posts = (state.posts || []).filter((p) => p.ok && keySet.has(dayKey(new Date(p.at)))).length;
  const hasReport = !!state.reports?.updatedAt;
  const periods = [
    [1, 'Ontem'],
    [7, '7 dias'],
    [30, '30 dias'],
    [90, '90 dias'],
  ];
  const top = (state.catalog?.products || []).slice(0, 4);

  return `
    <div class="card status"><span class="dot ${st.cls}"></span><div><strong>${esc(st.title)}</strong><span>${esc(st.text)}</span></div></div>
    <div class="chips" role="group" aria-label="Período">
      ${periods.map(([n, l]) => `<button class="chip" data-period="${n}" aria-pressed="${ui.period === n}">${l}</button>`).join('')}
    </div>
    <div class="grid kpis">
      <div class="card kpi highlight"><div class="label">Comissão Shopee</div><div class="value">${hasReport ? brl(sum.commission) : '—'}</div><div class="sub">${hasReport ? `${brl(sum.pending)} pendente` : 'aguardando a Shopee'}</div></div>
      <div class="card kpi"><div class="label">Vindo do Acha Tech</div><div class="value">${hasReport ? brl(sum.app) : '—'}</div><div class="sub">${hasReport ? `${sum.appOrders} pedidos pelos seus links` : 'links com marca do app'}</div></div>
      <div class="card kpi"><div class="label">Pedidos</div><div class="value">${hasReport ? sum.orders : '—'}</div><div class="sub">todos os seus links</div></div>
      <div class="card kpi"><div class="label">Posts publicados</div><div class="value">${posts}</div><div class="sub">no período</div></div>
    </div>
    <div class="card">
      <div class="card-head"><div><h2>Comissão por dia</h2><p class="muted small">Shopee · ${keys.length === 1 ? 'ontem' : `últimos ${keys.length} dias`}</p></div></div>
      ${hasReport ? chart(keys, days) : `<div class="empty"><strong>Sem relatório ainda</strong>O gráfico aparece quando a Open API da Shopee estiver conectada.</div>`}
    </div>
    <div class="card">
      <div class="card-head"><div><h2>Melhores achados agora</h2><p class="muted small">Maior índice no catálogo</p></div><a href="#produtos" class="small">Ver todos</a></div>
      ${top.length ? `<div class="list">${top.map(productRow).join('')}</div>` : `<div class="empty"><strong>Catálogo vazio</strong>O robô monta o catálogo assim que a Shopee estiver conectada.</div>`}
    </div>`;
}

function productRow(p) {
  return `<div class="row">
    ${p.image ? `<img class="thumb" src="${esc(safeImg(p.image))}" alt="" loading="lazy">` : '<div class="thumb"></div>'}
    <div><div class="title">${esc(p.name)}</div><div class="meta">${p.price != null ? brl(p.price) : 'preço no link'} · ${Math.round(p.commissionRate * 100)}% comissão</div></div>
    <span class="badge brand">Índice ${p.index}</span>
  </div>`;
}

function chart(keys, days) {
  // largura real do cartão, para o texto do gráfico ficar sempre em 11px
  const W = Math.max(260, Math.round(($('#view')?.clientWidth || 680) - 40));
  const H = 200;
  const pad = { l: 8, r: 8, t: 12, b: 26 };
  const vals = keys.map((k) => days[k] || { commission: 0, appCommission: 0 });
  const max = Math.max(1, ...vals.map((v) => v.commission));
  const bw = (W - pad.l - pad.r) / keys.length;
  const y = (v) => pad.t + (H - pad.t - pad.b) * (1 - v / max);
  const bars = vals
    .map((v, i) => {
      const x = pad.l + i * bw + bw * 0.15;
      const w = Math.max(1, bw * 0.7);
      const rest = Math.max(0, v.commission - v.appCommission);
      const yTotal = y(v.commission);
      const yApp = y(v.appCommission);
      return `<g><title>${shortDate(keys[i])}: ${brl(v.commission)} (Acha Tech ${brl(v.appCommission)})</title>
        ${rest > 0 ? `<rect class="bar rest" x="${x}" y="${yTotal}" width="${w}" height="${Math.max(0, yApp - yTotal)}" rx="2"/>` : ''}
        ${v.appCommission > 0 ? `<rect class="bar app" x="${x}" y="${yApp}" width="${w}" height="${Math.max(0, H - pad.b - yApp)}" rx="2"/>` : ''}</g>`;
    })
    .join('');
  const labels = [0, Math.floor((keys.length - 1) / 2), keys.length - 1]
    .filter((v, i, a) => a.indexOf(v) === i)
    .map((i) => `<text x="${pad.l + i * bw + bw / 2}" y="${H - 8}" text-anchor="middle">${shortDate(keys[i])}</text>`)
    .join('');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Comissão por dia">
      <line class="axis" x1="${pad.l}" x2="${W - pad.r}" y1="${H - pad.b}" y2="${H - pad.b}"/>
      <text x="${pad.l}" y="${pad.t + 2}">${brl(max)}</text>
      ${bars}${labels}
    </svg>
    <div class="legend"><span><i></i>Vindo do Acha Tech</span><span><i class="rest"></i>Outros links seus</span></div>`;
}

// ---------- Produtos ----------
function viewProdutos() {
  const all = state.catalog?.products || [];
  const niches = [...new Set(all.map((p) => p.niche))];
  let list = all.filter((p) => (ui.niche === 'todos' || p.niche === ui.niche) && (!ui.query || p.name.toLowerCase().includes(ui.query.toLowerCase())));
  const sorters = {
    index: (a, b) => b.index - a.index,
    comissao: (a, b) => b.commissionRate - a.commissionRate,
    vendas: (a, b) => b.sales - a.sales,
    desconto: (a, b) => b.discount - a.discount,
  };
  list = [...list].sort(sorters[ui.sort]);
  const nicheName = (id) => nicheLabel(id);
  return `
    <div class="toolbar">
      <input class="search" id="q" type="search" placeholder="Buscar produto" value="${esc(ui.query)}" aria-label="Buscar produto">
      <div class="chips" role="group" aria-label="Nicho">
        <button class="chip" data-niche="todos" aria-pressed="${ui.niche === 'todos'}">Todos (${all.length})</button>
        ${niches.map((n) => `<button class="chip" data-niche="${esc(n)}" aria-pressed="${ui.niche === n}">${esc(nicheName(n))}</button>`).join('')}
      </div>
      <label class="small muted">Ordenar por
        <select class="select" id="sort">
          ${[['index', 'Maior índice'], ['comissao', 'Maior comissão'], ['vendas', 'Mais vendidos'], ['desconto', 'Maior desconto']]
            .map(([v, l]) => `<option value="${v}" ${ui.sort === v ? 'selected' : ''}>${l}</option>`)
            .join('')}
        </select>
      </label>
      <p class="muted small" style="margin:0">Atualizado ${ago(state.catalog?.updatedAt)} · ${list.length} produtos</p>
    </div>
    ${
      list.length
        ? `<div class="products">${list.map(productCard).join('')}</div>`
        : `<div class="card empty"><strong>${all.length ? 'Nenhum produto com esse filtro' : 'Catálogo vazio'}</strong>${all.length ? 'Tente outro nicho ou busca.' : 'Conecte a Shopee na aba Canais.'}</div>`
    }`;
}

function nicheLabel(id) {
  if (state?.nicheNames?.[id]) return state.nicheNames[id];
  const map = { clima: 'Conforto térmico', audio: 'Áudio', casa: 'Casa inteligente', upgrade: 'Upgrade', manual: 'Seu link' };
  return map[id] || id;
}

function productCard(p) {
  return `<article class="card product">
    <div class="media">${p.image ? `<img src="${esc(safeImg(p.image))}" alt="" loading="lazy">` : ''}<span class="badge">Índice ${p.index}</span></div>
    <div class="body">
      <span class="niche">${esc(nicheLabel(p.niche))}</span>
      <div class="name">${esc(p.name)}</div>
      <div class="price">${p.price != null ? brl(p.price) : '—'}${p.discount >= 5 ? `<span class="off">-${p.discount}%</span>` : ''}</div>
      <div class="facts"><span>${Math.round(p.commissionRate * 100)}% comissão</span>${p.commissionValue != null ? `<span>≈ ${brl(p.commissionValue)}/venda</span>` : ''}<span>${compact(p.sales)} vendidos</span>${p.rating ? `<span>★ ${String(p.rating).replace('.', ',')}</span>` : ''}</div>
      <a class="more" href="${esc(safeUrl(p.productLink))}" target="_blank" rel="noopener">Ver na Shopee</a>
    </div>
  </article>`;
}

// ---------- Disparos ----------
function viewDisparos() {
  const posts = [...(state.posts || [])].reverse().slice(0, 60);
  const queue = (state.queue || []).filter((m) => m.status === 'pendente');
  const today = dayKey(new Date());
  const countToday = state.schedule?.day === today ? state.schedule.countToday : 0;
  return `
    <div class="grid kpis">
      <div class="card kpi"><div class="label">Posts hoje</div><div class="value">${countToday}</div><div class="sub">limite diário de segurança</div></div>
      <div class="card kpi"><div class="label">Próximo post</div><div class="value">${state.paused?.telegram ? 'Pausado' : state.schedule?.nextPostAt ? hhmm(state.schedule.nextPostAt) : 'Já'}</div><div class="sub">horário de Brasília</div></div>
    </div>
    <div class="card">
      <div class="card-head"><div><h2>Seus links na fila</h2><p class="muted small">Cole links de afiliado da Shopee no bot do Telegram</p></div></div>
      ${queue.length ? `<div class="list">${queue.map((m) => `<div class="row"><div class="thumb"></div><div><div class="title">${esc(m.title || m.link)}</div><div class="meta">adicionado ${ago(m.addedAt)}</div></div><span class="badge warn">Na fila</span></div>`).join('')}</div>` : '<p class="muted small" style="margin:0">Nenhum link na fila.</p>'}
    </div>
    <div class="card">
      <div class="card-head"><div><h2>Histórico</h2><p class="muted small">Últimos ${posts.length} disparos no Telegram</p></div></div>
      ${
        posts.length
          ? `<div class="list">${posts
              .map(
                (p) => `<div class="row">
            <span class="badge ${p.niche === 'manual' ? 'warn' : 'brand'}">${p.niche === 'manual' ? 'Seu link' : 'Auto'}</span>
            <div><div class="title">${esc(p.name)}</div><div class="meta">${dateTime(p.at)}${p.price != null ? ` · ${brl(p.price)}` : ''}${p.error ? ` · ${esc(p.error)}` : ''}</div></div>
            <span class="badge ${p.ok ? 'good' : 'bad'}">${p.ok ? 'Postado' : 'Falhou'}</span>
          </div>`,
              )
              .join('')}</div>`
          : '<div class="empty"><strong>Nenhum disparo ainda</strong>Os posts aparecem aqui assim que o canal estiver conectado.</div>'
      }
    </div>`;
}

// ---------- Canais ----------
function healthBadge(h, okText = 'Conectado') {
  if (!h) return '<span class="badge">Sem dados</span>';
  return h.ok ? `<span class="badge good">${okText}</span>` : '<span class="badge bad">Atenção</span>';
}

function viewCanais() {
  const h = state.health || {};
  const bot = state.telegram?.botUsername;
  const logs = [...(state.log || [])].reverse().slice(0, 40);
  return `
    <div class="channels">
      <div class="card channel">
        <div class="channel-head"><div class="channel-icon" style="background:#EE4D2D">S</div><div><h2>Shopee Afiliados</h2><p>${h.shopee?.ok ? 'Modo automático (Open API)' : 'Modo manual'}</p></div><span style="margin-left:auto">${h.shopee?.ok ? '<span class="badge good">Automático</span>' : '<span class="badge warn">Manual</span>'}</span></div>
        <p>${esc(h.shopee?.msg || 'Ainda não verificado.')}</p>
        ${h.shopee?.ok ? '' : `<ol class="steps"><li>No app ou no portal de afiliados da Shopee, copie o link de afiliado do produto.</li><li>Cole no bot do Telegram (pode ser vários, um por linha; opcional: <span class="code">LINK | nome | preço</span>).</li><li>Quando a Shopee liberar a Open API, cadastre <span class="code">SHOPEE_APP_ID</span> e <span class="code">SHOPEE_SECRET</span> no GitHub e o robô passa a achar produtos sozinho.</li></ol>`}
        ${h.reports ? `<p class="small">Relatório: ${esc(h.reports.msg)}</p>` : ''}
      </div>
      <div class="card channel">
        <div class="channel-head"><div class="channel-icon" style="background:#229ED9">T</div><div><h2>Telegram</h2><p>${bot ? `Bot @${esc(bot)}` : 'Canal de ofertas'}</p></div><span style="margin-left:auto">${healthBadge(h.telegram, state.telegram?.channelId ? 'Postando' : 'Bot ok')}</span></div>
        <p>${esc(h.telegram?.msg || 'Ainda não verificado.')}</p>
        ${state.telegram?.channelId ? '' : `<ol class="steps"><li>Crie o bot no <b>@BotFather</b> e cadastre o token como <span class="code">TELEGRAM_BOT_TOKEN</span>.</li><li>Mande <span class="code">/start</span> para o seu bot.</li><li>Crie um canal e adicione o bot como administrador.</li></ol>`}
      </div>
      <div class="card channel">
        <div class="channel-head"><div class="channel-icon" style="background:#25D366">W</div><div><h2>WhatsApp</h2><p>Próxima etapa</p></div><span style="margin-left:auto"><span class="badge">Em breve</span></span></div>
        <p>Precisa de um número só para as ofertas (chip ou eSIM). Não use o número do seu atendimento: uma automação banida derruba o WhatsApp do seu negócio.</p>
      </div>
      <div class="card channel">
        <div class="channel-head"><div class="channel-icon" style="background:linear-gradient(45deg,#F58529,#DD2A7B,#8134AF)">IG</div><div><h2>Instagram e Facebook</h2><p>Próxima etapa</p></div><span style="margin-left:auto"><span class="badge">Em breve</span></span></div>
        <p>Postagem automática pela API oficial da Meta, depois de criar o app no Meta for Developers e ligar o @achadinhostechbr_ a uma Página.</p>
      </div>
    </div>
    <div class="card">
      <div class="card-head"><div><h2>Registro do robô</h2><p class="muted small">O que aconteceu nas últimas rodadas</p></div></div>
      ${logs.length ? `<div class="log">${logs.map((l) => `<div><time>${dateTime(l.at)}</time><span class="${esc(l.level)}">${esc(l.msg)}</span></div>`).join('')}</div>` : '<p class="muted small" style="margin:0">Sem registros ainda.</p>'}
    </div>`;
}

// ---------- Ajustes ----------
function repoInfo() {
  const host = location.hostname;
  const m = host.match(/^([^.]+)\.github\.io$/);
  const repo = location.pathname.split('/').filter(Boolean)[0];
  return m && repo ? { owner: m[1], repo } : null;
}

function viewAjustes() {
  const r = repoInfo();
  const edit = r ? `https://github.com/${r.owner}/${r.repo}/edit/main/config/acha-tech.json` : null;
  const runs = r ? `https://github.com/${r.owner}/${r.repo}/actions` : null;
  return `
    <div class="card">
      <h2>Configurações do robô</h2>
      <p class="muted">Nichos, palavras-chave, filtros (nota, preço, comissão), pesos do índice, janela de horário, intervalo e limite diário ficam num único arquivo. Edite pelo GitHub (funciona no celular) e salve — a próxima rodada já usa os novos valores.</p>
      ${edit ? `<a class="btn primary" href="${edit}" target="_blank" rel="noopener">Editar configurações</a>` : '<p class="small muted">Abra o painel pelo endereço do GitHub Pages para ver o atalho de edição.</p>'}
    </div>
    <div class="card">
      <h2>Comandos do bot no Telegram</h2>
      <ol class="steps" style="list-style:none;padding:0">
        <li><span class="code">/status</span> como está o robô agora</li>
        <li><span class="code">/relatorio</span> comissões de ontem, 7 e 30 dias</li>
        <li><span class="code">/pausar</span> e <span class="code">/retomar</span> a postagem</li>
        <li><span class="code">/agora</span> posta na próxima rodada</li>
        <li><span class="code">/fila</span> seus links que ainda vão sair</li>
        <li><span class="code">/limpar</span> esvazia a fila</li>
        <li>Para agendar produtos, é só colar links de afiliado da Shopee no bot</li>
      </ol>
      <p class="muted small">O robô roda a cada 15 minutos no GitHub, então os comandos são lidos em até 15 minutos.</p>
    </div>
    <div class="card">
      <h2>Execuções</h2>
      <p class="muted">Última rodada: ${state.lastRunAt ? dateTime(state.lastRunAt) : 'nunca'}.</p>
      ${runs ? `<a class="btn" href="${runs}" target="_blank" rel="noopener">Ver execuções no GitHub</a>` : ''}
    </div>
    <div class="card">
      <h2>Sessão</h2>
      <p class="muted">Seus dados ficam criptografados no GitHub; só abrem com a senha do painel.</p>
      <button class="btn" id="logout2">Sair deste aparelho</button>
    </div>`;
}

// ---------- Eventos de cada tela ----------
function bind(r) {
  if (r === 'painel') {
    document.querySelectorAll('[data-period]').forEach((b) =>
      b.addEventListener('click', () => {
        ui.period = Number(b.dataset.period);
        render();
      }),
    );
  }
  if (r === 'produtos') {
    document.querySelectorAll('[data-niche]').forEach((b) =>
      b.addEventListener('click', () => {
        ui.niche = b.dataset.niche;
        render();
      }),
    );
    $('#sort').addEventListener('change', (e) => {
      ui.sort = e.target.value;
      render();
    });
    const q = $('#q');
    q.addEventListener('input', (e) => {
      ui.query = e.target.value;
      const pos = e.target.selectionStart;
      render();
      const nq = $('#q');
      nq.focus();
      nq.setSelectionRange(pos, pos);
    });
  }
  if (r === 'ajustes') $('#logout2').addEventListener('click', logout);
}

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

start();

// redesenha o gráfico quando a largura da tela muda (girar o celular, redimensionar a janela)
let resizeTimer = null;
let lastWidth = window.innerWidth;
window.addEventListener('resize', () => {
  if (window.innerWidth === lastWidth) return;
  lastWidth = window.innerWidth;
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => state && route() === 'painel' && render(), 200);
});
