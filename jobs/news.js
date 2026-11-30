// Notícias: recolhe candidatos de fontes públicas, pede ao Gemini para filtrar e classificar,
// valida a resposta por código e grava só o que passou.
//
// Limite conhecido: o filtro vê apenas o TÍTULO, a fonte e a data de cada notícia, não o texto do artigo.
// Por isso o resumo é instruído a não ir além do que o título afirma.
import { edgarCik, edgarFilings, editionsFor, googleNews } from "./lib/sources.js";
import { cleanName, dayIso, daysBetween, slug, sleep } from "./lib/util.js";

const WINDOW_DAYS = 7;          // só notícias da última semana
const MAX_CANDIDATES = 12;      // por empresa, enviados ao filtro
const MAX_STORED = 6;           // por empresa, guardados em cada execução
const BATCH = 10;               // empresas por chamada à IA (o nível gratuito tem poucos pedidos por dia)
const REPUBLISH_DAYS = 21;      // acontecimento mais antigo do que isto face à publicação = republicação
const US_EXCHANGES = new Set(["NASDAQ", "NYSE"]);
const PERIODIC = /\((10-K|10-Q|20-F)\)/;
const RELEVANCE = ["high", "medium", "low"];
const KINDS = ["fact", "analyst", "speculation"];

const norm = (t) => slug(t).slice(0, 50);

/** Junta notícias e documentos oficiais de uma empresa, sem repetidos e sem o que já está guardado. */
export async function collectCandidates(company, { known, now, secUa, fetchFn, wait = sleep }) {
  const since = dayIso(now - WINDOW_DAYS * 864e5);
  const found = [], errors = [];
  let filings = [];
  const attempt = async (label, fn) => { try { found.push(...(await fn())); } catch (e) { errors.push(`${label}: ${e.message}`); } };

  if (company.cik && secUa) await attempt("SEC", async () => (filings = await edgarFilings(company.cik, since, secUa, fetchFn)));
  for (const [i, edition] of editionsFor(company.country).entries()) {
    if (i) await wait(1500); // espaço entre pedidos ao Google News
    await attempt("Google News", () => googleNews(cleanName(company.name), edition, fetchFn, wait));
  }

  const seen = new Set();
  const fresh = found.filter((c) => {
    if (!c.published_at || dayIso(c.published_at) < since || new Date(c.published_at) > new Date(now + 864e5)) return false;
    const key = norm(c.title);
    if (!key || seen.has(key) || known.urls.has(c.url) || known.titles.has(key)) return false;
    seen.add(key);
    return true;
  });
  // Documentos oficiais primeiro, depois as mais recentes.
  fresh.sort((a, b) => (b.official ? 1 : 0) - (a.official ? 1 : 0) || b.published_at.localeCompare(a.published_at));
  return { candidates: fresh.slice(0, MAX_CANDIDATES), errors, filings };
}

export const SYSTEM = `És um analista que filtra notícias para um investidor de longo prazo. O investidor quer saber o que muda no NEGÓCIO das empresas, não na cotação.

Recebes, por empresa, uma lista numerada de títulos de notícias e de documentos oficiais, com fonte e data. NÃO tens acesso ao texto dos artigos.

Regras obrigatórias:
1. Devolve apenas os itens que podem ter impacto real no negócio ou nas perspetivas da empresa: resultados e previsões, mudanças de estratégia, aquisições e vendas, produtos importantes, problemas operacionais, processos judiciais e regulação, mudanças na administração, cadeia de abastecimento, contratos relevantes, entrada ou saída de mercados, concorrência, tecnologia. Ignora o resto: oscilações de preço, preços-alvo, listas de "ações para comprar", análise técnica, artigos genéricos de mercado e conteúdo promocional.
2. Ignora itens sobre OUTRA empresa com nome ou ticker parecido. Usa o ticker, a bolsa, o país e o setor indicados para confirmar.
3. Ignora republicações de acontecimentos antigos.
4. Se vários itens tratam do mesmo acontecimento, dá a todos a MESMA event_key. Se o acontecimento já consta em "Acontecimentos já registados", usa exatamente essa chave.
5. summary: uma frase em português de Portugal que diz APENAS o que o título afirma. Não acrescentes números, causas ou pormenores que não estejam no título.
6. why e impact são a tua interpretação: escreve-os como possibilidade ("pode", "poderá"), nunca como facto.
7. kind: "fact" para factos confirmados pela empresa ou por documentos oficiais; "analyst" para opiniões e estimativas de analistas; "speculation" para rumores e notícias com fontes não identificadas.
8. relevance: "high" só para acontecimentos que mudam a tese sobre a empresa; "medium" para desenvolvimentos relevantes; "low" para o que tem interesse menor.
9. event_date: a data do acontecimento em AAAA-MM-DD se o título a permitir saber; caso contrário, cadeia vazia.
10. Se nada for relevante, devolve uma lista vazia. Nunca inventes itens.`;

export const SCHEMA = {
  type: "OBJECT", required: ["items"],
  properties: { items: { type: "ARRAY", items: {
    type: "OBJECT", required: ["s", "relevance", "kind", "summary", "why", "impact", "event_date", "event_key"],
    properties: {
      s: { type: "INTEGER", description: "número do item na lista" },
      relevance: { type: "STRING", enum: RELEVANCE }, kind: { type: "STRING", enum: KINDS },
      summary: { type: "STRING" }, why: { type: "STRING" }, impact: { type: "STRING" },
      event_date: { type: "STRING" }, event_key: { type: "STRING", description: "identificador curto e estável do acontecimento, ex.: resultados-t3-2026" },
    },
  } } },
};

/** Texto enviado à IA. Devolve também o índice número → candidato, usado para validar a resposta. */
export function buildPrompt(batch) {
  const index = new Map();
  let n = 0;
  const blocks = batch.map(({ company, candidates, events }) => {
    const lines = candidates.map((c) => { index.set(++n, { company, candidate: c }); return `[${n}] ${c.title} | ${c.source || "fonte desconhecida"} | ${dayIso(c.published_at)}`; });
    const meta = [company.ticker, company.exchange, company.country, company.sector].filter(Boolean).join(", ");
    return `## ${company.name} (${meta})\nAcontecimentos já registados: ${events.length ? events.join(", ") : "nenhum"}\n${lines.join("\n")}`;
  });
  return { prompt: blocks.join("\n\n"), index };
}

const clip = (s, max) => String(s ?? "").trim().slice(0, max);

/**
 * Aceita da resposta da IA apenas o que é verificável:
 * o número tem de existir na lista enviada, e título, ligação, fonte e data vêm SEMPRE do candidato recolhido, nunca da IA.
 */
export function validate(items, index, { userId, knownEvents }) {
  const rows = new Map();
  for (const it of Array.isArray(items) ? items : []) {
    const hit = index.get(it?.s);
    if (!hit || !RELEVANCE.includes(it.relevance) || !KINDS.includes(it.kind)) continue;
    const key = slug(it.event_key);
    const summary = clip(it.summary, 400);
    if (!key || !summary) continue;
    const { company, candidate } = hit;
    if (knownEvents.get(company.id)?.has(key)) continue;                    // acontecimento já registado
    const published = dayIso(candidate.published_at);
    let eventDate = /^\d{4}-\d{2}-\d{2}$/.test(it.event_date) && !isNaN(Date.parse(it.event_date)) ? it.event_date : null;
    if (eventDate && eventDate > published) eventDate = null;               // data no futuro: não é fiável
    if (eventDate && daysBetween(eventDate, published) > REPUBLISH_DAYS) continue; // republicação de algo antigo
    const row = {
      user_id: userId, company_id: company.id, title: clip(candidate.title, 300), url: candidate.url, source: clip(candidate.source, 120) || null,
      published_at: candidate.published_at, event_date: eventDate, summary, why: clip(it.why, 400) || null, impact: clip(it.impact, 400) || null,
      relevance: it.relevance, kind: candidate.official ? "fact" : it.kind, event_key: key, _official: !!candidate.official,
    };
    // Vários itens sobre o mesmo acontecimento: fica um só, de preferência o documento oficial, depois o mais antigo.
    const id = `${company.id}|${key}`, prev = rows.get(id);
    if (!prev || (row._official && !prev._official) || (row._official === prev._official && row.published_at < prev.published_at)) rows.set(id, row);
  }
  const perCompany = new Map();
  const order = { high: 0, medium: 1, low: 2 };
  return [...rows.values()].sort((a, b) => order[a.relevance] - order[b.relevance]).filter((r) => {
    const n = perCompany.get(r.company_id) ?? 0;
    perCompany.set(r.company_id, n + 1);
    return n < MAX_STORED;
  }).map(({ _official, ...row }) => row);
}

/** Tarefa completa para um utilizador. Uma falha numa empresa ou num lote não trava os restantes. */
export async function runNews({ userId, db, ask, secUa, fetchFn = fetch, now = Date.now(), pause = sleep }) {
  const companies = await db.select("companies", `user_id=eq.${userId}&order=name.asc`);
  if (!companies.length) return { status: "ok", message: "Sem empresas" };
  const recent = await db.select("news", `user_id=eq.${userId}&created_at=gte.${new Date(now - 45 * 864e5).toISOString()}&limit=2000`);
  const analyses = await db.select("analyses", `user_id=eq.${userId}&order=created_at.desc&limit=1000`);
  const requests = await db.select("requests", `user_id=eq.${userId}&order=created_at.desc&limit=1000`);
  let refreshes = 0;
  const problems = [];

  // Empresas americanas sem identificador SEC: procurar uma vez e guardar.
  if (secUa) for (const c of companies.filter((x) => !x.cik && US_EXCHANGES.has(x.exchange))) {
    try { const cik = await edgarCik(c.ticker, secUa, fetchFn); if (cik) { c.cik = cik; await db.update("companies", `id=eq.${c.id}`, { cik }); } }
    catch (e) { problems.push(`CIK ${c.ticker}: ${e.message}`); break; }
  }

  const knownEvents = new Map(), work = [];
  for (const company of companies) {
    const mine = recent.filter((n) => n.company_id === company.id);
    knownEvents.set(company.id, new Set(mine.map((n) => n.event_key)));
    const known = { urls: new Set(mine.map((n) => n.url)), titles: new Set(mine.map((n) => norm(n.title))) };
    const { candidates, errors, filings } = await collectCandidates(company, { known, now, secUa, fetchFn, wait: pause });
    // Relatório trimestral ou anual novo na SEC: pedir uma análise atualizada, uma vez por relatório.
    // Só para empresas que já têm análise (as novas são analisadas automaticamente na primeira vez).
    const report = filings.filter((f) => PERIODIC.test(f.title)).sort((a, b) => b.published_at.localeCompare(a.published_at))[0];
    const covered = (rows) => rows.some((r) => r.company_id === company.id && r.created_at >= report.published_at);
    if (report && analyses.some((a) => a.company_id === company.id) && !covered(analyses) && !covered(requests)) {
      try {
        const [req] = await db.insert("requests", [{ user_id: userId, company_id: company.id, kind: "analysis", status: "pending", message: `Novo relatório na SEC: ${report.title}` }]);
        requests.push(req ?? { company_id: company.id, created_at: new Date(now).toISOString() });
        refreshes++;
      } catch (e) { problems.push(`${company.ticker} pedido de análise: ${e.message}`); }
    }
    problems.push(...errors.map((e) => `${company.ticker} ${e}`));
    if (candidates.length) work.push({ company, candidates, events: [...knownEvents.get(company.id)].slice(0, 30) });
    await pause(1500); // não martelar as fontes
  }

  let saved = 0, high = 0, failedBatches = 0;
  for (let i = 0; i < work.length; i += BATCH) {
    const { prompt, index } = buildPrompt(work.slice(i, i + BATCH));
    try {
      const rows = validate((await ask({ system: SYSTEM, prompt, schema: SCHEMA }))?.items, index, { userId, knownEvents });
      if (rows.length) {
        const inserted = await db.insert("news", rows, "user_id,company_id,event_key");
        saved += inserted?.length ?? 0;
        high += (inserted ?? []).filter((r) => r.relevance === "high").length;
      }
    } catch (e) { failedBatches++; problems.push(`Filtro: ${e.message}`); }
    if (i + BATCH < work.length) await pause(5000); // respeitar o limite por minuto do nível gratuito
  }

  const batches = Math.ceil(work.length / BATCH);
  const status = batches && failedBatches === batches ? "failed" : problems.length ? "partial" : "ok";
  const summary = `${saved} ${saved === 1 ? "notícia nova" : "notícias novas"}${high ? ` (${high} de relevância elevada)` : ""}${refreshes ? ` · ${refreshes} ${refreshes === 1 ? "análise pedida" : "análises pedidas"} por relatório novo na SEC` : ""}`;
  return { status, message: [summary, ...problems.slice(0, 3)].join(" · ").slice(0, 300) };
}
