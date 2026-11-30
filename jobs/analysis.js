// Análise fundamental de uma empresa (secções A a F e conclusão).
//
// A IA analisa e resume; não é fonte de factos. Recebe material recolhido e numerado, e cada facto tem de
// apontar para uma dessas fontes. O código descarta factos sem fonte válida e só mostra ligações que ele próprio recolheu.
import { edgarReports, userDocument, wikipediaIntro } from "./lib/sources.js";
import { cleanName, dayIso, sleep } from "./lib/util.js";

const MAX_PER_RUN = 4;   // análises por execução: são pedidos grandes, e o nível gratuito tem limite por minuto
const TITLES = { A: "Estado geral", B: "Modelo de negócio", C: "Vantagens competitivas", D: "Gestão e estratégia", E: "Saúde financeira e operacional", F: "Riscos e oportunidades" };
const STATES = ["growing", "stable", "deteriorating", "unknown"];
const STATE_PT = { growing: "a crescer", stable: "estável", deteriorating: "a deteriorar-se", unknown: "sem avaliação" };

const clip = (s, max) => String(s ?? "").trim().slice(0, max);
const list = (v, max = 5) => (Array.isArray(v) ? v : []).map((x) => clip(x, 260)).filter(Boolean).slice(0, max);

export const SYSTEM = `És um analista fundamental que escreve para um investidor de longo prazo. O objetivo é ele perceber como está realmente a empresa e o seu negócio, não a cotação.

Recebes fontes numeradas ([1], [2], …): excertos de relatórios oficiais, documentos indicados pelo investidor, contexto enciclopédico e notícias recentes já filtradas. Pode vir um documento PDF em anexo, que corresponde à fonte indicada como tal.

Escreve seis secções:
A. Estado geral: como está o negócio; a crescer, a estagnar ou a deteriorar-se; situação operacional; posição no setor.
B. Modelo de negócio: como ganha dinheiro; principais fontes de receita, produtos e mercados geográficos; o que impulsiona o negócio.
C. Vantagens competitivas: se existem e de que tipo (marca, tecnologia, escala, distribuição, barreiras à entrada); posição face aos concorrentes; se estão a reforçar-se ou a enfraquecer.
D. Gestão e estratégia: mudanças na administração; se a estratégia está a funcionar; decisões recentes; alocação de capital; problemas de governação.
E. Saúde financeira e operacional: INTERPRETAÇÃO da evolução de receitas, margens, rentabilidade, dívida, fluxos de caixa e investimento. No máximo cinco números em toda a secção, só os que ajudam a compreender.
F. Riscos e oportunidades: riscos atuais, ameaças competitivas, dependências de mercados, produtos ou clientes; oportunidades e tendências.

Regras obrigatórias:
1. Usa APENAS as fontes fornecidas. Não uses conhecimento próprio para afirmar factos, números ou acontecimentos.
2. Cada ponto é "fact" (afirmação que consta de uma fonte) ou "interpretation" (leitura tua a partir dos factos). Todo o "fact" tem de indicar em sources os números das fontes que o sustentam.
3. Não confundas previsões e objetivos da empresa com resultados obtidos: diz sempre qual dos dois é.
4. Se as fontes não chegam para uma secção, deixa-a sem pontos. Não preenchas com generalidades. Se faltar base para várias secções, marca insufficient como verdadeiro.
5. Indica o período a que os dados se referem quando isso importa (as fontes têm data).
6. Entre dois e quatro pontos por secção, cada um com uma ou duas frases.
7. Conclusão: síntese curta e objetiva da situação, aspetos positivos, preocupações e o que acompanhar nos próximos meses.
8. Nunca faças recomendações de compra ou venda nem comentes se a ação está cara ou barata.
9. Se uma fonte for sobre outra empresa de nome parecido, ignora-a.
10. Escreve em português de Portugal, claro e direto.`;

const strings = { type: "ARRAY", items: { type: "STRING" } };
export const SCHEMA = {
  type: "OBJECT", required: ["state", "insufficient", "sections", "conclusion"],
  properties: {
    state: { type: "STRING", enum: STATES }, insufficient: { type: "BOOLEAN" },
    sections: { type: "ARRAY", items: { type: "OBJECT", required: ["key", "points"], properties: {
      key: { type: "STRING", enum: Object.keys(TITLES) },
      points: { type: "ARRAY", items: { type: "OBJECT", required: ["text", "kind", "sources"], properties: { text: { type: "STRING" }, kind: { type: "STRING", enum: ["fact", "interpretation"] }, sources: { type: "ARRAY", items: { type: "INTEGER" } } } } },
    } } },
    conclusion: { type: "OBJECT", required: ["summary", "positives", "concerns", "watch"], properties: { summary: { type: "STRING" }, positives: strings, concerns: strings, watch: strings } },
  },
};

/** Recolhe e numera as fontes de uma empresa. Cada falha fica registada em `notes`, sem travar as restantes. */
export async function gatherMaterial(company, { news, secUa, fetchFn }) {
  const sources = [], notes = [];
  const add = (items) => { for (const s of [items].flat().filter(Boolean)) sources.push({ ...s, n: sources.length + 1 }); };
  const attempt = async (label, fn) => { try { add(await fn()); } catch (e) { notes.push(`${label}: ${e.message}`); } };

  if (company.cik && secUa) await attempt("SEC", () => edgarReports(company.cik, secUa, fetchFn));
  if (company.ir_url) await attempt("Documento", () => userDocument(company.ir_url, fetchFn));
  await attempt("Wikipédia", () => wikipediaIntro(cleanName(company.name), fetchFn));
  add(news.slice(0, 15).map((n) => ({ title: `Notícia: ${n.title}`, url: n.url, date: dayIso(n.published_at), text: `${n.source ?? ""}. ${n.summary ?? ""}`.trim() })));
  return { sources, notes };
}

export function buildPrompt(company, sources, previous, today) {
  const meta = [company.ticker, company.exchange, company.country, company.sector].filter(Boolean).join(", ");
  const portrait = previous ? `estado: ${STATE_PT[previous.state]}. ${previous.summary ?? ""} Preocupações: ${(previous.concerns ?? []).join("; ") || "—"}` : "ainda não existe";
  return `# ${company.name} (${meta})\nData de hoje: ${today}\nRetrato anterior (${previous ? dayIso(previous.created_at) : "—"}): ${portrait}\n\n## Fontes\n\n${sources.map((s) => `[${s.n}] ${s.title}${s.date ? ` (${s.date})` : ""}\n${s.text}`).join("\n\n")}`;
}

/**
 * Valida a resposta: factos sem fonte válida são descartados, as referências a fontes inexistentes são retiradas,
 * e os títulos e a ordem das secções são fixados pelo código. Devolve null se não sobrar nada utilizável.
 */
export function validAnalysis(out, sources) {
  const valid = new Set(sources.map((s) => s.n)), cited = new Set();
  const sections = Object.entries(TITLES).map(([key, title]) => {
    const raw = (Array.isArray(out?.sections) ? out.sections : []).filter((s) => s?.key === key).flatMap((s) => (Array.isArray(s.points) ? s.points : []));
    const points = raw.map((p) => ({ text: clip(p?.text, 600), kind: p?.kind === "fact" ? "fact" : "interpretation", sources: [...new Set((Array.isArray(p?.sources) ? p.sources : []).filter((n) => valid.has(n)))] }))
      .filter((p) => p.text && (p.kind === "interpretation" || p.sources.length)).slice(0, 5);
    points.forEach((p) => p.sources.forEach((n) => cited.add(n)));
    return { key, title, points };
  });
  const facts = sections.flatMap((s) => s.points).filter((p) => p.kind === "fact").length;
  const summary = clip(out?.conclusion?.summary, 700);
  if (!facts || !summary) return null;
  const empty = sections.filter((s) => !s.points.length).length;
  return {
    state: STATES.includes(out.state) ? out.state : "unknown",
    insufficient: !!out.insufficient || empty >= 2,
    sections,
    conclusion: { summary, positives: list(out.conclusion.positives), concerns: list(out.conclusion.concerns), watch: list(out.conclusion.watch) },
    sources: sources.filter((s) => cited.has(s.n)).map(({ n, title, url, date }) => ({ n, title, url, date })),
  };
}

/** O que há para analisar: pedidos feitos na app e empresas que ainda não têm nenhuma análise. */
export async function pendingWork(db, userId) {
  const [companies, requests, analyses] = await Promise.all([
    db.select("companies", `user_id=eq.${userId}&order=created_at.asc`),
    db.select("requests", `user_id=eq.${userId}&order=created_at.asc&limit=2000`),
    db.select("analyses", `user_id=eq.${userId}&order=created_at.desc&limit=1000`),
  ]);
  // Uma empresa nova é analisada automaticamente uma vez. Se falhar (ex.: sem documentos), fica um pedido falhado
  // e não volta a ser tentada sozinha: o utilizador vê o motivo na app e pede de novo depois de corrigir os dados.
  const analysed = new Set(analyses.map((a) => a.company_id)), tried = new Set(requests.map((r) => r.company_id)), work = new Map();
  for (const r of requests.filter((x) => x.status === "pending")) { const c = companies.find((x) => x.id === r.company_id); if (c) work.set(c.id, { company: c, requests: [...(work.get(c.id)?.requests ?? []), r.id] }); }
  for (const c of companies) if (!analysed.has(c.id) && !tried.has(c.id)) work.set(c.id, { company: c, requests: [] });
  return [...work.values()];
}

export async function runAnalysis({ userId, db, ask, secUa, fetchFn = fetch, now = Date.now(), pause = sleep }) {
  const all = await pendingWork(db, userId);
  if (!all.length) return { status: "ok", message: "Nada para analisar" };
  // Pedidos feitos na app primeiro; depois as empresas que ainda não têm análise.
  const work = [...all.filter((w) => w.requests.length), ...all.filter((w) => !w.requests.length)].slice(0, MAX_PER_RUN);
  const news = await db.select("news", `user_id=eq.${userId}&published_at=gte.${new Date(now - 90 * 864e5).toISOString()}&order=published_at.desc&limit=1000`);
  const snapshots = await db.select("snapshots", `user_id=eq.${userId}&order=created_at.desc&limit=3000`);
  const done = [], failed = [];

  let deferred = 0;
  for (const [i, { company, requests }] of work.entries()) {
    if (deferred) { deferred++; continue; }
    if (i) await pause(15000);
    let error = null;
    try {
      const mine = news.filter((n) => n.company_id === company.id && n.relevance !== "low");
      const { sources, notes } = await gatherMaterial(company, { news: mine, secUa, fetchFn });
      // Só notícias e Wikipédia não chegam para uma análise fundamental: é preciso pelo menos um documento da empresa.
      if (!sources.some((s) => !s.title.startsWith("Notícia:") && !s.title.startsWith("Wikipédia:"))) {
        throw new Error(`Sem documentos da empresa para analisar${notes.length ? ` (${notes.join("; ")})` : ""}. Indica nos dados da empresa o PDF do último relatório anual ou a página de relações com investidores.`);
      }
      const out = await ask({ system: SYSTEM, prompt: buildPrompt(company, sources, snapshots.find((s) => s.company_id === company.id), dayIso(now)), schema: SCHEMA, files: sources.filter((s) => s.file).map((s) => s.file) });
      const content = validAnalysis(out, sources);
      if (!content) throw new Error("A análise gerada não tinha factos apoiados nas fontes e foi rejeitada.");
      await db.insert("analyses", [{ user_id: userId, company_id: company.id, content }]);
      await db.insert("snapshots", [{ user_id: userId, company_id: company.id, state: content.state, summary: content.conclusion.summary, strengths: content.conclusion.positives, concerns: content.conclusion.concerns, watch: content.conclusion.watch, origin: "analysis" }]);
      done.push(company.ticker);
    } catch (e) {
      // Sem quota do Gemini de momento: não é uma falha da empresa. O pedido fica em espera para a próxima execução.
      if (e.code === "GEMINI_UNAVAILABLE") { deferred = 1; continue; }
      error = String(e.message ?? e).slice(0, 400); failed.push(`${company.ticker}: ${error}`);
    }
    for (const id of requests) await db.update("requests", `id=eq.${id}`, { status: error ? "failed" : "done", message: error, finished_at: new Date().toISOString() });
    // Uma empresa nova sem documentos não deve ser tentada de hora a hora: fica registado um pedido falhado, visível na app.
    if (error && !requests.length) await db.insert("requests", [{ user_id: userId, company_id: company.id, kind: "analysis", status: "failed", message: error, finished_at: new Date().toISOString() }]);
  }
  const left = all.length - work.length + deferred;
  const waiting = deferred ? "Gemini sem quota de momento; as restantes ficam para a próxima execução" : "";
  return {
    status: !failed.length && !deferred ? "ok" : done.length || deferred ? "partial" : "failed",
    message: [`${done.length} ${done.length === 1 ? "análise feita" : "análises feitas"}${left ? `, ${left} em fila` : ""}`, waiting, ...failed.slice(0, 2)].filter(Boolean).join(" · ").slice(0, 300),
  };
}
