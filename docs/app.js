// Fundamentos — interface. Sem passo de compilação: é este o ficheiro que corre no browser.
// Estrutura: utilitários → estado e carregamento → ecrãs (funções que devolvem HTML) → ações.
import { CONFIG } from "./config.js";
import { demo, store } from "./store.js";

const $ = (s) => document.querySelector(s);
// Todo o texto vindo da base de dados passa por esc() antes de entrar no HTML.
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const safeUrl = (u) => (/^https?:\/\//i.test(u || "") ? esc(u) : "#");
const date = (d, long) => (d ? new Date(d).toLocaleDateString("pt-PT", long ? { day: "numeric", month: "long", year: "numeric" } : { day: "numeric", month: "short" }) : "");
const daysAgo = (d) => Math.floor((Date.now() - new Date(d).getTime()) / 864e5);
const ago = (d) => { const n = daysAgo(d); return n <= 0 ? "hoje" : n === 1 ? "ontem" : `há ${n} dias`; };
const pctTxt = (v) => (v == null ? "—" : `${v > 0 ? "+" : ""}${Number(v).toLocaleString("pt-PT", { maximumFractionDigits: 1 })}%`);

const ICONS = {
  home: '<path d="M4 11l8-7 8 7v9h-5v-6H9v6H4z"/>', building: '<path d="M4 21V5l8-2v18M12 9l8 2v10M2 21h20M8 8v.01M8 12v.01M8 16v.01M16 14v.01M16 17v.01"/>',
  doc: '<path d="M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6"/>', gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>',
  chev: '<path d="M9 6l6 6-6 6"/>', plus: '<path d="M12 5v14M5 12h14"/>',
};
const ic = (n) => `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n]}</svg>`;

// Bolsas mais comuns: escolher a bolsa preenche o país e o sufixo do símbolo de cotação,
// o que evita confundir empresas com o mesmo ticker em mercados diferentes.
const EXCHANGES = [
  ["NASDAQ", "Estados Unidos", ""], ["NYSE", "Estados Unidos", ""], ["Euronext Lisboa", "Portugal", ".LS"], ["Euronext Paris", "França", ".PA"],
  ["Euronext Amesterdão", "Países Baixos", ".AS"], ["Euronext Bruxelas", "Bélgica", ".BR"], ["Xetra (Frankfurt)", "Alemanha", ".DE"], ["Bolsa de Madrid", "Espanha", ".MC"],
  ["Borsa Italiana", "Itália", ".MI"], ["London Stock Exchange", "Reino Unido", ".L"], ["SIX Swiss Exchange", "Suíça", ".SW"], ["Nasdaq Estocolmo", "Suécia", ".ST"],
  ["Nasdaq Copenhaga", "Dinamarca", ".CO"], ["Nasdaq Helsínquia", "Finlândia", ".HE"], ["Oslo Børs", "Noruega", ".OL"], ["Outra", "", ""],
];
const SECTORS = ["Tecnologia", "Saúde", "Financeiro", "Consumo discricionário", "Consumo básico", "Indústria", "Energia", "Serviços de utilidade pública", "Materiais", "Imobiliário", "Comunicações", "Outro"];
const WEEKDAYS = ["Domingo", "Segunda-feira", "Terça-feira", "Quarta-feira", "Quinta-feira", "Sexta-feira", "Sábado"];
const STATE = { growing: ["A crescer", "good"], stable: ["Estável", ""], deteriorating: ["A deteriorar-se", "bad"], unknown: ["Sem avaliação", ""] };
const RELEVANCE = { high: ["Relevância elevada", "bad"], medium: ["Relevância média", "warn"], low: ["Relevância baixa", ""] };
const KIND = { fact: "Facto confirmado", analyst: "Opinião de analistas", speculation: "Especulação", interpretation: "Interpretação" };
const TASKS = { news: "Recolha de notícias", prices: "Cotações", weekly: "Relatório semanal", monthly: "Relatório mensal", analysis: "Análises fundamentais", notify: "Notificações" };
const STALE_ANALYSIS_DAYS = 120;

// ───────── estado ─────────
const S = { user: null, loaded: false, error: null, companies: [], snapshots: [], analyses: [], news: [], reports: [], requests: [], jobs: [], settings: null, reportKind: "weekly", sure: null, login: { step: "email", email: "", error: "" } };

async function load() {
  S.error = null;
  try {
    const [companies, snapshots, analyses, news, reports, requests, jobs, settings] = await Promise.all([
      store.list("companies", { order: "name", asc: true }), store.list("snapshots"), store.list("analyses", { limit: 100 }),
      store.list("news", { order: "published_at", limit: 300 }), store.list("reports", { order: "period_end", limit: 120 }),
      store.list("requests", { limit: 50 }), store.list("job_runs", { order: "started_at", limit: 60 }), store.settings(),
    ]);
    Object.assign(S, { companies, snapshots, analyses, news, reports, requests, jobs, settings, loaded: true });
  } catch (e) {
    S.error = e.message; S.loaded = true;
  }
}
// As listas vêm da mais recente para a mais antiga, por isso find() devolve a última.
const company = (id) => S.companies.find((c) => c.id === id);
const snapshotOf = (id) => S.snapshots.find((s) => s.company_id === id);
const analysisOf = (id) => S.analyses.find((a) => a.company_id === id);
const pendingOf = (id) => S.requests.find((r) => r.company_id === id && (r.status === "pending" || r.status === "running"));
const lastJob = (task) => S.jobs.find((j) => j.task === task);

function toast(msg) {
  const el = $("#toast"); el.textContent = msg; el.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => { el.hidden = true; }, 2600);
}

// ───────── peças ─────────
const statePill = (id) => { const s = snapshotOf(id); const [label, cls] = STATE[s?.state ?? "unknown"]; return `<span class="pill ${cls}">${label}</span>`; };
const priceRow = (p) => (p ? `<div class="price" title="Variação da cotação. Não mede o estado do negócio."><span>Cotação</span><span>semana <b>${pctTxt(p.w)}</b></span><span>mês <b>${pctTxt(p.m)}</b></span><span>ano <b>${pctTxt(p.ytd)}</b></span></div>` : "");
const bullets = (title, arr) => (arr?.length ? `<div class="stack" style="gap:4px"><h3>${title}</h3><ul class="plain">${arr.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>` : "");
const companyItem = (c) => `<a class="item" href="#/empresa/${c.id}"><span class="mono">${esc(c.ticker.slice(0, 4))}</span><span class="tx"><b>${esc(c.name)}</b><span>${esc(c.ticker)} · ${esc(c.exchange)}</span></span>${statePill(c.id)}${ic("chev")}</a>`;

function newsItem(n, withCompany) {
  const [rel, cls] = RELEVANCE[n.relevance] ?? RELEVANCE.low;
  return `<article class="news">
    <div class="row"><span class="pill ${cls}">${rel}</span><span class="pill">${KIND[n.kind] ?? ""}</span></div>
    <a class="t" href="${safeUrl(n.url)}" target="_blank" rel="noopener noreferrer">${esc(n.title)}</a>
    <span class="small muted">${withCompany ? `${esc(company(n.company_id)?.name ?? "")} · ` : ""}${esc(n.source ?? "")} · ${date(n.published_at, true)}</span>
    ${n.summary ? `<p>${esc(n.summary)}</p>` : ""}
    <dl>${n.why ? `<div><dt>Porque importa: </dt><dd>${esc(n.why)}</dd></div>` : ""}${n.impact ? `<div><dt>Possível impacto: </dt><dd>${esc(n.impact)}</dd></div>` : ""}</dl>
  </article>`;
}
const header = (title, sub, action = "") => `<div class="row between"><div><h1>${title}</h1>${sub ? `<p class="muted small" style="margin-top:4px">${sub}</p>` : ""}</div>${action}</div>`;
const demoBanner = () => (demo ? `<div class="banner"><span>Modo de demonstração: os dados ficam só neste browser e a empresa de exemplo é fictícia.</span>${S.companies.some((c) => c.id === "demo-company") ? '<button class="btn sm quiet" data-act="clear-demo">Limpar exemplos</button>' : ""}</div>` : "");

// ───────── ecrãs ─────────
const V = {};

V.dashboard = () => {
  const report = S.reports[0];
  const important = S.news.filter((n) => n.relevance === "high" && daysAgo(n.published_at) <= 14).slice(0, 5);
  const attention = S.companies.filter((c) => snapshotOf(c.id)?.state === "deteriorating" || report?.content?.summary?.attention?.includes(c.name));
  const newsJob = lastJob("news");
  const today = new Date().toLocaleDateString("pt-PT", { weekday: "long", day: "numeric", month: "long" });
  if (!S.companies.length) {
    return `${demoBanner()}${header("Fundamentos", today)}<div class="card empty"><h2>Ainda não acompanhas nenhuma empresa</h2><p>Adiciona as empresas em que investes para começares a receber notícias relevantes e relatórios.</p><a class="btn" href="#/nova">${ic("plus")}Adicionar empresa</a></div>`;
  }
  return `${demoBanner()}${header("Fundamentos", today)}
  ${newsJob?.status === "failed" ? `<div class="banner">A última recolha de notícias falhou (${ago(newsJob.started_at)}). Os dados podem estar desatualizados.<a class="btn sm quiet" href="#/definicoes">Ver estado</a></div>` : ""}
  ${report ? `<a class="card feature link" href="#/relatorio/${report.id}"><span class="eyebrow">Último relatório ${report.kind === "weekly" ? "semanal" : "mensal"}</span><h2>${date(report.period_start)} a ${date(report.period_end, true)}</h2><p class="muted">${esc(report.content?.summary?.text ?? "")}</p></a>`
    : `<div class="card"><span class="eyebrow">Relatórios</span><p class="muted">O primeiro relatório semanal aparece aqui depois da primeira execução automática.</p></div>`}
  <div class="stack"><h2>Notícias importantes</h2>${important.length ? `<div class="list">${important.map((n) => newsItem(n, true)).join("")}</div>` : `<p class="muted">Sem notícias de relevância elevada nos últimos 14 dias.</p>`}
    <p class="small muted">${newsJob ? `Última recolha: ${ago(newsJob.started_at)}.` : "Ainda não houve nenhuma recolha automática de notícias."}</p></div>
  ${attention.length ? `<div class="stack"><h2>A merecer atenção</h2><div class="list">${attention.map(companyItem).join("")}</div></div>` : ""}
  <div class="stack"><div class="row between"><h2>Empresas</h2><a class="small muted" href="#/empresas">Ver todas (${S.companies.length})</a></div><div class="list">${S.companies.slice(0, 5).map(companyItem).join("")}</div></div>`;
};

V.empresas = () => `${header("Empresas", `${S.companies.length} ${S.companies.length === 1 ? "empresa acompanhada" : "empresas acompanhadas"}`, `<a class="btn sm" href="#/nova">${ic("plus")}Adicionar</a>`)}
  ${S.companies.length ? `<div class="list">${S.companies.map(companyItem).join("")}</div>` : `<div class="card empty"><p>Adiciona a primeira empresa para começar.</p></div>`}`;

V.empresa = (id) => {
  const c = company(id);
  if (!c) return `<a class="back" href="#/empresas">${ic("chev")}Empresas</a><div class="card empty"><p>Empresa não encontrada.</p></div>`;
  const a = analysisOf(id), pending = pendingOf(id), news = S.news.filter((n) => n.company_id === id).slice(0, 20);
  const lastReq = S.requests.find((r) => r.company_id === id);
  const failed = lastReq?.status === "failed" && (!a || a.created_at < lastReq.created_at) ? lastReq : null;
  const meta = [c.ticker, c.exchange, c.country, c.sector].filter(Boolean).map(esc).join(" · ");
  const srcs = a?.content?.sources ?? [];
  const ref = (n) => { const s = srcs.find((x) => x.n === n); return s ? `<a class="ref" href="${safeUrl(s.url)}" target="_blank" rel="noopener noreferrer" title="${esc(s.title)}">[${n}]</a>` : ""; };
  const stale = a && daysAgo(a.created_at) > STALE_ANALYSIS_DAYS;
  const analysis = a ? `
    <div class="row between"><span class="small muted">Atualizada em ${date(a.created_at, true)}</span>${stale ? '<span class="pill warn">Pode estar desatualizada</span>' : ""}</div>
    ${a.content.insufficient ? '<div class="banner">A informação disponível foi insuficiente para algumas secções.</div>' : ""}
    <div>${(a.content.sections ?? []).map((s, i) => `<details class="sec" ${i === 0 ? "open" : ""}><summary><span class="k">${esc(s.key)}</span>${esc(s.title)}</summary>
      ${(s.points ?? []).map((p) => `<div class="pt"><span class="tag">${KIND[p.kind] ?? ""}</span><p>${esc(p.text)}${(p.sources ?? []).map(ref).join("")}</p></div>`).join("") || '<div class="pt muted">Sem informação suficiente.</div>'}</details>`).join("")}</div>
    ${a.content.conclusion ? `<div class="card" style="background:var(--surface-2);border:0"><h3>Conclusão</h3><p>${esc(a.content.conclusion.summary)}</p><div class="cols">${bullets("Aspetos positivos", a.content.conclusion.positives)}${bullets("Preocupações", a.content.conclusion.concerns)}${bullets("A acompanhar", a.content.conclusion.watch)}</div></div>` : ""}
    ${srcs.length ? `<div class="stack" style="gap:6px"><h3>Fontes</h3><ol class="sources">${srcs.map((s) => `<li value="${s.n}"><a href="${safeUrl(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.title)}</a>${s.date ? ` · ${date(s.date, true)}` : ""}</li>`).join("")}</ol></div>` : ""}`
    : `<p class="muted">Ainda não há análise desta empresa. ${pending ? "" : "Pede a primeira abaixo."}</p>`;
  return `<a class="back" href="#/empresas">${ic("chev")}Empresas</a>
  <div class="stack" style="gap:6px"><div class="row between"><h1>${esc(c.name)}</h1>${statePill(id)}</div><p class="muted">${meta}</p>
    ${c.since ? `<p class="small muted">Acompanho desde ${date(c.since, true)}</p>` : ""}${priceRow(c.price)}</div>
  <div class="card"><div class="row between"><h2>Análise fundamental</h2></div>${analysis}
    ${failed ? `<div class="banner">O último pedido de análise não teve resultado: ${esc(failed.message ?? "erro desconhecido")}</div>` : ""}
    ${pending ? `<div class="banner" style="background:var(--accent-bg);color:var(--accent)">Pedido de análise registado ${ago(pending.created_at)}. Costuma ficar pronta em poucos minutos; no máximo, na próxima hora.</div>`
      : `<button class="btn quiet" data-act="analyse" data-id="${c.id}">${a ? "Atualizar análise" : "Pedir análise"}</button>`}
    <p class="small muted">Não é uma recomendação de compra ou venda. Cada afirmação indica se é um facto com fonte ou uma interpretação.</p></div>
  <div class="stack"><h2>Notícias</h2>${news.length ? `<div class="list">${news.map((n) => newsItem(n)).join("")}</div>` : `<p class="muted">Sem notícias relevantes registadas.</p>`}</div>
  <div class="row"><a class="btn quiet" href="#/empresa/${c.id}/editar">Editar dados</a>${c.ir_url ? `<a class="btn quiet" href="${safeUrl(c.ir_url)}" target="_blank" rel="noopener noreferrer">Relações com investidores</a>` : ""}
    <button class="btn danger" data-act="remove" data-id="${c.id}">${S.sure === c.id ? "Confirmar: remover" : "Remover"}</button></div>`;
};

V.form = (id) => {
  const c = id ? company(id) : {};
  if (id && !c) return V.empresa(id);
  const opt = (list, cur) => list.map((x) => `<option ${x === cur ? "selected" : ""}>${esc(x)}</option>`).join("");
  const known = EXCHANGES.map((e) => e[0]);
  return `<a class="back" href="${id ? `#/empresa/${id}` : "#/empresas"}">${ic("chev")}Voltar</a>
  <h1>${id ? "Editar empresa" : "Adicionar empresa"}</h1>
  <form class="card" data-form="company" data-id="${id ?? ""}">
    <div class="field"><label for="fName">Nome da empresa</label><input id="fName" name="name" required maxlength="120" value="${esc(c.name)}" autocomplete="off"></div>
    <div class="grid2">
      <div class="field"><label for="fTicker">Ticker</label><input id="fTicker" name="ticker" required maxlength="15" value="${esc(c.ticker)}" autocapitalize="characters" autocomplete="off" spellcheck="false"></div>
      <div class="field"><label for="fEx">Bolsa</label><select id="fEx" name="exchange">${opt(known, known.includes(c.exchange) ? c.exchange : c.exchange ? "Outra" : "NASDAQ")}</select></div>
      <div class="field"><label for="fCountry">País</label><input id="fCountry" name="country" maxlength="60" value="${esc(c.country ?? (id ? "" : "Estados Unidos"))}"></div>
      <div class="field"><label for="fSector">Setor</label><select id="fSector" name="sector"><option value="">—</option>${opt(SECTORS, c.sector)}</select></div>
      <div class="field"><label for="fSince">Invisto desde <span class="muted">(opcional)</span></label><input id="fSince" name="since" type="date" value="${esc(c.since)}"></div>
      <div class="field"><label for="fSym">Símbolo de cotação</label><input id="fSym" name="quote_symbol" maxlength="20" value="${esc(c.quote_symbol)}" autocomplete="off" spellcheck="false"><small>Preenchido a partir do ticker e da bolsa. Corrige se for diferente.</small></div>
    </div>
    <div class="field"><label for="fIr">Página de relações com investidores <span class="muted">(opcional)</span></label><input id="fIr" name="ir_url" type="url" maxlength="300" placeholder="https://" value="${esc(c.ir_url)}"><small>Pode ser o PDF do último relatório anual. É a principal fonte da análise nas empresas europeias, que não têm documentos na SEC.</small></div>
    <p class="small" id="fErr" style="color:var(--bad)" role="alert" hidden></p>
    <button class="btn" type="submit">${id ? "Guardar" : "Adicionar"}</button>
  </form>`;
};

V.relatorios = () => {
  const list = S.reports.filter((r) => r.kind === S.reportKind);
  return `${header("Relatórios", "Histórico de relatórios semanais e mensais")}
  <div class="seg" role="group">${[["weekly", "Semanais"], ["monthly", "Mensais"]].map(([k, l]) => `<button type="button" data-act="report-kind" data-k="${k}" aria-pressed="${S.reportKind === k}">${l}</button>`).join("")}</div>
  ${list.length ? `<div class="list">${list.map((r) => `<a class="item" href="#/relatorio/${r.id}"><span class="tx"><b>${date(r.period_start)} a ${date(r.period_end, true)}</b><span>${esc((r.content?.summary?.text ?? "").slice(0, 90))}</span></span>${ic("chev")}</a>`).join("")}</div>`
    : `<div class="card empty"><p>Ainda não há relatórios ${S.reportKind === "weekly" ? "semanais" : "mensais"}.</p><p class="small">São gerados automaticamente no dia e hora escolhidos nas definições.</p></div>`}`;
};

V.relatorio = (id) => {
  const r = S.reports.find((x) => x.id === id);
  if (!r) return `<a class="back" href="#/relatorios">${ic("chev")}Relatórios</a><div class="card empty"><p>Relatório não encontrado.</p></div>`;
  const sum = r.content?.summary ?? {};
  const block = (c) => {
    const news = (c.news_ids ?? []).map((nid) => S.news.find((n) => n.id === nid)).filter(Boolean);
    return `<div class="card"><div class="row between"><h2><a href="#/empresa/${esc(c.company_id)}" style="text-decoration:none">${esc(c.name)}</a></h2>${c.status === "none" ? '<span class="pill">Sem novidades</span>' : ""}</div>
      ${c.status === "none" ? '<p class="muted">Não foram identificados desenvolvimentos relevantes.</p>' : `<p>${esc(c.overview)}</p>
      ${bullets("O que mudou", c.changes)}<div class="cols">${bullets("Aspetos positivos", c.positives)}${bullets("Aspetos negativos", c.negatives)}${bullets("A acompanhar", c.watch)}</div>
      ${news.length ? `<div class="stack" style="gap:4px"><h3>Notícias</h3><ul class="plain">${news.map((n) => `<li><a href="${safeUrl(n.url)}" target="_blank" rel="noopener noreferrer">${esc(n.title)}</a> <span class="small muted">· ${esc(n.source ?? "")}, ${date(n.published_at)}</span></li>`).join("")}</ul></div>` : ""}`}
      ${priceRow(c.price)}</div>`;
  };
  return `<a class="back" href="#/relatorios">${ic("chev")}Relatórios</a>
  <div><span class="eyebrow">Relatório ${r.kind === "weekly" ? "semanal" : "mensal"}</span><h1>${date(r.period_start)} a ${date(r.period_end, true)}</h1><p class="small muted" style="margin-top:4px">Gerado em ${date(r.created_at, true)}</p></div>
  <div class="card feature"><h2>Resumo do portefólio</h2><p>${esc(sum.text)}</p>
    ${sum.highlights?.length ? `<ul class="plain">${sum.highlights.map((h) => `<li><b>${esc(h.name)}:</b> ${esc(h.text)}</li>`).join("")}</ul>` : ""}
    ${sum.trends?.length ? bullets("Tendências comuns", sum.trends) : ""}${sum.attention?.length ? `<p class="muted small">A merecer atenção: ${sum.attention.map(esc).join(", ")}</p>` : ""}</div>
  ${(r.content?.companies ?? []).map(block).join("")}`;
};

V.definicoes = () => {
  const s = S.settings;
  const sw = (key, label, sub = "") => `<div class="item"><span class="tx"><b>${label}</b>${sub ? `<span>${sub}</span>` : ""}</span><button type="button" class="swt" role="switch" aria-checked="${!!s[key]}" aria-label="${label}" data-act="toggle" data-k="${key}"><i></i></button></div>`;
  const pushOk = "serviceWorker" in navigator && "PushManager" in window;
  const status = Object.entries(TASKS).map(([task, label]) => {
    const j = lastJob(task);
    const [txt, cls] = !j ? ["Ainda sem execuções", ""] : j.status === "ok" ? ["A funcionar", "good"] : j.status === "partial" ? ["Com falhas parciais", "warn"] : ["Falhou", "bad"];
    return `<div class="item"><span class="tx"><b>${label}</b><span>${j ? `${ago(j.started_at)}${j.message ? ` · ${esc(j.message)}` : ""}` : "Aparece depois da primeira execução automática"}</span></span><span class="pill ${cls}">${txt}</span></div>`;
  }).join("");
  return `${header("Definições")}${demoBanner()}
  <div class="stack"><h2>Relatório semanal</h2><div class="list">${sw("weekly_enabled", "Receber relatório semanal")}
    <div class="item"><div class="grid2" style="flex:1">
      <div class="field"><label for="sDay">Dia</label><select id="sDay" data-set="weekly_day">${WEEKDAYS.map((d, i) => `<option value="${i}" ${s.weekly_day === i ? "selected" : ""}>${d}</option>`).join("")}</select></div>
      <div class="field"><label for="sHour">Hora (${esc(s.timezone)})</label><select id="sHour" data-set="weekly_hour">${[...Array(24)].map((_, h) => `<option value="${h}" ${s.weekly_hour === h ? "selected" : ""}>${String(h).padStart(2, "0")}:00</option>`).join("")}</select></div>
    </div></div></div><p class="small muted">O relatório pode chegar alguns minutos depois da hora marcada.</p></div>
  <div class="stack"><h2>Relatório mensal</h2><div class="list">${sw("monthly_enabled", "Receber relatório mensal", "No primeiro dia de cada mês")}</div></div>
  <div class="stack"><h2>Notificações</h2><div class="list">
    ${sw("notify_reports", "Novo relatório disponível")}${sw("notify_news", "Notícia de relevância elevada")}
    <div class="item"><span class="tx"><b>Notificações neste dispositivo</b><span>${pushOk ? "No iPhone, a app tem de estar no ecrã principal." : "No iPhone: abre no Safari, Partilhar → Adicionar ao ecrã principal, e volta aqui dentro da app."}</span></span><button type="button" class="btn sm quiet" data-act="push" ${pushOk ? "" : "disabled"}>Ativar</button></div>
    <div class="item"><div class="field" style="flex:1"><label for="sEmail">Email de reserva <span class="muted">(opcional)</span></label><input id="sEmail" type="email" data-set="email" value="${esc(s.email)}" placeholder="nome@exemplo.pt"><small>Usado para os avisos se as notificações falharem.</small></div></div>
  </div></div>
  <div class="stack"><h2>Estado de funcionamento</h2><div class="list">${status}</div></div>
  <div class="stack"><h2>Conta</h2><div class="list"><div class="item"><span class="tx"><b>${esc(S.user?.email)}</b><span>${demo ? "Sem ligação ao Supabase" : "Sessão iniciada"}</span></span>${demo ? "" : '<button type="button" class="btn sm quiet" data-act="logout">Sair</button>'}</div></div></div>`;
};

V.login = () => `<div class="stack" style="padding-top:12vh;gap:18px"><div><span class="eyebrow">Fundamentos</span><h1>Entrar</h1></div>
  <form class="card" data-form="login">
    ${S.login.step === "email"
      ? `<div class="field"><label for="lEmail">Email</label><input id="lEmail" name="email" type="email" required autocomplete="email" value="${esc(S.login.email)}"></div><button class="btn" type="submit">Enviar código</button>`
      : `<p class="muted">Enviámos um código de 6 dígitos para ${esc(S.login.email)}.</p><div class="field"><label for="lCode">Código</label><input id="lCode" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required></div><button class="btn" type="submit">Entrar</button><button class="btn quiet" type="button" data-act="login-back">Usar outro email</button>`}
    ${S.login.error ? `<p class="small" style="color:var(--bad)" role="alert">${esc(S.login.error)}</p>` : ""}
  </form></div>`;

// ───────── navegação ─────────
function route() {
  const [, name = "", id, sub] = location.hash.split("/");
  if (name === "empresa" && id) return sub === "editar" ? ["form", id, "empresas"] : ["empresa", id, "empresas"];
  if (name === "nova") return ["form", null, "empresas"];
  if (name === "relatorio" && id) return ["relatorio", id, "relatorios"];
  if (["empresas", "relatorios", "definicoes"].includes(name)) return [name, null, name];
  return ["dashboard", null, "dashboard"];
}

function render(enter) {
  const view = $("#view"), tabs = $("#tabs");
  if (!S.user) { tabs.hidden = true; view.innerHTML = V.login(); return; }
  const [name, id, tab] = route();
  tabs.hidden = false;
  tabs.innerHTML = [["dashboard", "#/", "home", "Dashboard"], ["empresas", "#/empresas", "building", "Empresas"], ["relatorios", "#/relatorios", "doc", "Relatórios"], ["definicoes", "#/definicoes", "gear", "Definições"]]
    .map(([k, href, icon, label]) => `<a href="${href}" ${tab === k ? 'aria-current="page"' : ""}>${ic(icon)}${label}</a>`).join("");
  if (!S.loaded) { view.innerHTML = '<p class="boot">A carregar…</p>'; return; }
  if (S.error) { view.innerHTML = `<div class="card empty"><h2>Não foi possível carregar os dados</h2><p>${esc(S.error)}</p><button class="btn" data-act="reload">Tentar outra vez</button></div>`; return; }
  view.innerHTML = V[name](id);
  // Com uma análise pedida, vai verificando se já chegou.
  clearTimeout(render.poll);
  if (name === "empresa" && pendingOf(id)) render.poll = setTimeout(() => load().then(() => render()), 30000);
  if (enter) { view.classList.remove("enter"); void view.offsetWidth; view.classList.add("enter"); window.scrollTo(0, 0); }
}

// ───────── ações ─────────
const urlB64 = (b64) => Uint8Array.from(atob(b64.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(b64.length / 4) * 4, "=")), (ch) => ch.charCodeAt(0));

async function enablePush() {
  if (!CONFIG.vapidPublicKey) return toast("Falta configurar as notificações (ver README).");
  if ((await Notification.requestPermission()) !== "granted") return toast("Permissão recusada nas definições do dispositivo.");
  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64(CONFIG.vapidPublicKey) })).toJSON();
  await store.save("push_subscriptions", { id: sub.endpoint, p256dh: sub.keys.p256dh, auth: sub.keys.auth, device: navigator.userAgent.slice(0, 120) });
  toast("Notificações ativas neste dispositivo.");
}

async function act(fn) { try { await fn(); } catch (e) { toast(e.message || "Algo correu mal."); } }

document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-act]");
  if (!el) return;
  const { act: a, id, k } = el.dataset;
  act(async () => {
    if (a === "reload") { S.loaded = false; render(); await load(); }
    else if (a === "report-kind") S.reportKind = k;
    else if (a === "toggle") { S.settings[k] = !S.settings[k]; render(); await store.saveSettings({ [k]: S.settings[k] }); return; }
    else if (a === "analyse") { S.requests.unshift(await store.save("requests", { company_id: id, kind: "analysis", status: "pending" })); store.dispatch(); toast("Pedido de análise registado."); }
    else if (a === "remove") {
      if (S.sure !== id) { S.sure = id; render(); return; }
      await store.remove("companies", id); S.sure = null; await load(); toast("Empresa removida."); location.hash = "#/empresas"; return;
    }
    else if (a === "clear-demo") { store.clearDemo(); await load(); toast("Exemplos removidos."); }
    else if (a === "push") { await enablePush(); return; }
    else if (a === "logout") { await store.signOut(); S.user = null; S.loaded = false; }
    else if (a === "login-back") S.login = { step: "email", email: "", error: "" };
    render();
  });
});

document.addEventListener("submit", (e) => {
  const form = e.target.closest("[data-form]");
  if (!form) return;
  e.preventDefault();
  const f = Object.fromEntries(new FormData(form));
  act(async () => {
    if (form.dataset.form === "login") {
      try {
        if (S.login.step === "email") { await store.sendCode(f.email.trim()); S.login = { step: "code", email: f.email.trim(), error: "" }; }
        else { await store.verifyCode(S.login.email, f.code.trim()); await start(); return; }
      } catch (err) { S.login.error = S.login.step === "email" ? "Não foi possível enviar o código." : "Código errado ou expirado."; }
      render(); return;
    }
    // empresa: validar duplicados (mesmo ticker na mesma bolsa) antes de gravar
    const id = form.dataset.id || undefined;
    const row = { name: f.name.trim(), ticker: f.ticker.trim().toUpperCase(), exchange: f.exchange, country: f.country.trim() || null, sector: f.sector || null, since: f.since || null, quote_symbol: f.quote_symbol.trim().toUpperCase() || null, ir_url: f.ir_url.trim() || null };
    const clash = S.companies.find((c) => c.id !== id && c.ticker === row.ticker && c.exchange === row.exchange);
    const err = $("#fErr");
    if (clash) { err.textContent = `Já acompanhas ${clash.name} com este ticker nesta bolsa.`; err.hidden = false; return; }
    const saved = await store.save("companies", id ? { id, ...row } : row);
    await load(); toast(id ? "Alterações guardadas." : "Empresa adicionada."); location.hash = `#/empresa/${saved.id}`;
  });
});

// Formulário da empresa: a bolsa preenche o país e o símbolo de cotação.
function syncSymbol(touchCountry) {
  const ex = EXCHANGES.find((x) => x[0] === $("#fEx")?.value);
  if (!ex) return;
  if (touchCountry && ex[1]) $("#fCountry").value = ex[1];
  const t = $("#fTicker").value.trim().toUpperCase();
  if (t) $("#fSym").value = t + ex[2];
}
document.addEventListener("change", (e) => {
  if (e.target.id === "fEx") syncSymbol(true);
  const key = e.target.dataset?.set;
  if (key) act(async () => {
    const value = e.target.type === "email" ? e.target.value.trim() : Number(e.target.value);
    S.settings[key] = value; await store.saveSettings({ [key]: value }); toast("Guardado.");
  });
});
document.addEventListener("input", (e) => { if (e.target.id === "fTicker") syncSymbol(false); });
window.addEventListener("hashchange", () => { S.sure = null; render(true); });

// ───────── arranque ─────────
async function start() {
  S.user = await store.user();
  render();
  if (!S.user) return;
  await load();
  render(true);
}

act(async () => {
  try { await store.init(); } catch {
    $("#view").innerHTML = '<div class="card empty"><h2>Sem ligação</h2><p>Não foi possível ligar ao serviço de dados. Verifica a rede e tenta outra vez.</p><button class="btn" onclick="location.reload()">Tentar outra vez</button></div>';
    return;
  }
  // Só reage a mudanças reais de sessão, para não redesenhar o ecrã a meio de um formulário.
  store.onAuth(async () => { if (!!(await store.user()) !== !!S.user) start(); });
  await start();
  // Voltar à app depois de algum tempo: recarregar, para não mostrar dados antigos como atuais.
  let hiddenAt = 0;
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) hiddenAt = Date.now();
    else if (S.user && Date.now() - hiddenAt > 5 * 60 * 1000) load().then(() => render());
  });
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
});
